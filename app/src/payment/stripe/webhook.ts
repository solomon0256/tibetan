import { type MiddlewareConfigFn, HttpError } from 'wasp/server'
import { type PaymentsWebhook } from 'wasp/server/api'
import type { PrismaClient } from '@prisma/client'
import express from 'express'
import type { Stripe } from 'stripe'
import { stripe } from './stripeClient'
import {
  paymentPlans,
  PaymentPlanId,
  SubscriptionStatus,
  type PaymentPlanEffect,
} from '../plans'
import { updateUserStripePaymentDetails } from './paymentDetails'
import { emailSender } from 'wasp/server/email'
import { assertUnreachable } from '../../shared/utils'
import { requireNodeEnvVar } from '../../server/utils'
import {
  parseWebhookPayload,
  type InvoicePaidData,
  type SessionCompletedData,
  type SubscriptionDeletedData,
  type SubscriptionUpdatedData,
} from './webhookPayload'
import { UnhandledWebhookEventError } from '../errors'

export const stripeWebhook: PaymentsWebhook = async (request, response, context) => {
  try {
    const rawStripeEvent = constructStripeEvent(request)
    const { eventName, data } = await parseWebhookPayload(rawStripeEvent)
    const prismaUserDelegate = context.entities.User

    switch (eventName) {
      case 'checkout.session.completed':
        await handleCheckoutSessionCompleted(data, prismaUserDelegate)
        break
      case 'invoice.paid':
        await handleInvoicePaid(data, prismaUserDelegate)
        break
      case 'customer.subscription.updated':
        await handleCustomerSubscriptionUpdated(data, prismaUserDelegate)
        break
      case 'customer.subscription.deleted':
        await handleCustomerSubscriptionDeleted(data, prismaUserDelegate)
        break
      default:
        assertUnreachable(eventName)
    }
    return response.json({ received: true })
  } catch (err) {
    if (err instanceof UnhandledWebhookEventError) {
      console.error(err.message)
      return response.status(422).json({ error: err.message })
    }
    console.error('Webhook error:', err)
    if (err instanceof HttpError) {
      return response.status(err.statusCode).json({ error: err.message })
    }
    return response.status(400).json({ error: 'Error processing Stripe webhook event' })
  }
}

function constructStripeEvent(request: express.Request): Stripe.Event {
  try {
    const secret = requireNodeEnvVar('STRIPE_WEBHOOK_SECRET')
    const sig = request.headers['stripe-signature']
    if (!sig) throw new HttpError(400, 'Stripe webhook signature not provided')
    return stripe.webhooks.constructEvent(request.body, sig, secret)
  } catch {
    throw new HttpError(500, 'Error constructing Stripe webhook event')
  }
}

export const stripeMiddlewareConfigFn: MiddlewareConfigFn = (middlewareConfig) => {
  // Webhook 需要 raw body
  middlewareConfig.delete('express.json')
  middlewareConfig.set('express.raw', express.raw({ type: 'application/json' }))
  return middlewareConfig
}

/* ------------------------------- Handlers ---------------------------------- */

async function handleCheckoutSessionCompleted(
  session: SessionCompletedData,
  prismaUserDelegate: PrismaClient['user']
) {
  const isSuccessfulOneTimePayment = session.mode === 'payment' && session.payment_status === 'paid'
  if (isSuccessfulOneTimePayment) {
    await saveSuccessfulOneTimePayment(session, prismaUserDelegate)
  }
}

async function saveSuccessfulOneTimePayment(
  session: SessionCompletedData,
  prismaUserDelegate: PrismaClient['user']
) {
  const userStripeId = session.customer
  const lineItems = await getCheckoutLineItemsBySessionId(session.id)
  const lineItemPriceId = extractPriceId(lineItems)
  const planId = getPlanIdByPriceId(lineItemPriceId)
  const plan = paymentPlans[planId]
  const { numOfCreditsPurchased } = getPlanEffectPaymentDetails({ planId, planEffect: plan.effect })

  return updateUserStripePaymentDetails(
    { userStripeId, numOfCreditsPurchased, datePaid: new Date() },
    prismaUserDelegate
  )
}

// 订阅类成功付款（含续费）会走 invoice.paid
async function handleInvoicePaid(invoice: InvoicePaidData, prismaUserDelegate: PrismaClient['user']) {
  await saveActiveSubscription(invoice, prismaUserDelegate)
}

/** 保存订阅状态，并尽量写入当前周期结束时间 */
async function saveActiveSubscription(
  invoice: InvoicePaidData,
  prismaUserDelegate: PrismaClient['user']
) {
  const userStripeId = invoice.customer
  const datePaid = new Date(invoice.period_start * 1000)
  const priceId = extractPriceId(invoice.lines)
  const subscriptionPlan = getPlanIdByPriceId(priceId)

  // 关键：从 invoice.subscription 拿到订阅 id，然后向 Stripe 查询 current_period_end
  let currentPeriodEnd: number | undefined
  const subId = (invoice as any)?.subscription as string | undefined
  if (subId) {
    const subResp = await stripe.subscriptions.retrieve(subId)
    // 兼容不同 SDK 形态：有的返回 Response<Subscription>，有的直接返回 Subscription
    const subData = (subResp as any).data ?? subResp
    currentPeriodEnd = (subData as any)?.current_period_end as number | undefined
  }

  return updateUserStripePaymentDetails(
    {
      userStripeId,
      datePaid,
      subscriptionPlan,
      subscriptionStatus: SubscriptionStatus.Active,
      currentPeriodEnd, // 允许 undefined
    },
    prismaUserDelegate
  )
}

async function handleCustomerSubscriptionUpdated(
  subscription: SubscriptionUpdatedData,
  prismaUserDelegate: PrismaClient['user']
) {
  const userStripeId = subscription.customer
  let subscriptionStatus: SubscriptionStatus | undefined
  const priceId = extractPriceId(subscription.items)
  const subscriptionPlan = getPlanIdByPriceId(priceId)

  if (subscription.status === SubscriptionStatus.Active) {
    subscriptionStatus = subscription.cancel_at_period_end
      ? SubscriptionStatus.CancelAtPeriodEnd
      : SubscriptionStatus.Active
  } else if (subscription.status === SubscriptionStatus.PastDue) {
    subscriptionStatus = SubscriptionStatus.PastDue
  }

  if (subscriptionStatus) {
    const currentPeriodEnd = (subscription as any)?.current_period_end as number | undefined
    const user = await updateUserStripePaymentDetails(
      { userStripeId, subscriptionPlan, subscriptionStatus, currentPeriodEnd },
      prismaUserDelegate
    )

    if (subscription.cancel_at_period_end && user?.email) {
      await emailSender.send({
        to: user.email,
        subject: 'We hate to see you go :(',
        text: 'We hate to see you go. Here is a sweet offer...',
        html: 'We hate to see you go. Here is a sweet offer...',
      })
    }
    return user
  }
}

async function handleCustomerSubscriptionDeleted(
  subscription: SubscriptionDeletedData,
  prismaUserDelegate: PrismaClient['user']
) {
  const userStripeId = subscription.customer
  return updateUserStripePaymentDetails(
    { userStripeId, subscriptionStatus: SubscriptionStatus.Deleted, currentPeriodEnd: null },
    prismaUserDelegate
  )
}

/* -------------------------------- Helpers ---------------------------------- */

function extractPriceId(
  items: Stripe.ApiList<Stripe.LineItem> | SubscriptionUpdatedData['items'] | InvoicePaidData['lines']
): string {
  if (!items?.data?.length) throw new HttpError(400, 'No items in stripe event object')
  if (items.data.length > 1) throw new HttpError(400, 'More than one item in stripe event object')

  const item = items.data[0]
  if ('price' in item && (item as any).price?.id) return (item as any).price.id as string
  if ('pricing' in item) {
    const priceId = (item as any).pricing?.price_details?.price as string | undefined
    if (priceId) return priceId
  }
  throw new HttpError(400, 'Unable to extract price id from item')
}

async function getCheckoutLineItemsBySessionId(sessionId: string) {
  const { line_items } = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['line_items'] })
  if (!line_items) throw new HttpError(400, 'No line items found in checkout session')
  return line_items
}

function getPlanIdByPriceId(priceId: string): PaymentPlanId {
  const planId = Object.values(PaymentPlanId).find(
    (pid) => paymentPlans[pid].getPaymentProcessorPlanId() === priceId
  )
  if (!planId) throw new Error(`No plan with Stripe price id ${priceId}`)
  return planId
}

function getPlanEffectPaymentDetails({
  planId,
  planEffect,
}: {
  planId: PaymentPlanId
  planEffect: PaymentPlanEffect
}): { subscriptionPlan: PaymentPlanId | undefined; numOfCreditsPurchased: number | undefined } {
  switch (planEffect.kind) {
    case 'subscription':
      return { subscriptionPlan: planId, numOfCreditsPurchased: undefined }
    case 'credits':
      return { subscriptionPlan: undefined, numOfCreditsPurchased: planEffect.amount }
    default:
      assertUnreachable(planEffect)
  }
}

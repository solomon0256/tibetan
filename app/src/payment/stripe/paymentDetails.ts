import type { SubscriptionStatus } from '../plans'
import { PaymentPlanId } from '../plans'
import type { PrismaClient } from '@prisma/client'

/**
 * 统一更新用户的 Stripe 相关支付信息。
 * 支持写入 / 清空 subscriptionCurrentPeriodEnd：
 * - 传 number = unix 秒
 * - 传 Date = 直接写入
 * - 传 null = 清空字段
 * - 不传 = 保持不变
 */
export const updateUserStripePaymentDetails = async (
  {
    userStripeId,
    subscriptionPlan,
    subscriptionStatus,
    datePaid,
    numOfCreditsPurchased,
    currentPeriodEnd,
  }: {
    userStripeId: string
    subscriptionPlan?: PaymentPlanId
    subscriptionStatus?: SubscriptionStatus
    numOfCreditsPurchased?: number
    datePaid?: Date
    currentPeriodEnd?: number | Date | null
  },
  userDelegate: PrismaClient['user']
) => {
  // 统一归一化为 Date | null | undefined
  let normalizedEnd: Date | null | undefined = undefined
  if (currentPeriodEnd === null) {
    normalizedEnd = null
  } else if (typeof currentPeriodEnd === 'number') {
    normalizedEnd = new Date(currentPeriodEnd * 1000) // Stripe 用秒
  } else if (currentPeriodEnd instanceof Date) {
    normalizedEnd = currentPeriodEnd
  }

  return userDelegate.update({
    where: { paymentProcessorUserId: userStripeId },
    data: {
      paymentProcessorUserId: userStripeId,
      subscriptionPlan,
      subscriptionStatus,
      datePaid,
      // 关键：只写归一化后的值，不再做 *1000 算术运算
      subscriptionCurrentPeriodEnd: normalizedEnd,
      credits:
        numOfCreditsPurchased !== undefined
          ? { increment: numOfCreditsPurchased }
          : undefined,
    },
  })
}

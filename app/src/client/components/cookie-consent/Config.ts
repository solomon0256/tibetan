// app/src/client/components/cookie-consent/Config.ts
import type { CookieConsentConfig } from 'vanilla-cookieconsent';

declare global {
  interface Window {
    dataLayer: any[];
    gtag?: (...args: any[]) => void;
  }
}

function loadGoogleAnalyticsOnce(gaId: string) {
  // 防止重复注入
  if (document.getElementById('ga-script')) return;

  const script = document.createElement('script');
  script.id = 'ga-script';
  script.src = `https://www.googletagmanager.com/gtag/js?id=${gaId}`;
  script.async = true;
  document.head.appendChild(script);

  window.dataLayer = window.dataLayer || [];
  window.gtag = function (...args: any[]) {
    window.dataLayer.push(args);
  };

  window.gtag('js', new Date());
  window.gtag('config', gaId);
}

const getConfig = () => {
  // See configuration options:
  // https://cookieconsent.orestbida.com/reference/configuration-reference.html
  const config: CookieConsentConfig = {
    root: 'body',
    autoShow: true,
    disablePageInteraction: false,
    hideFromBots: import.meta.env.PROD ? true : false,
    mode: 'opt-in',
    revision: 0,

    cookie: {
      name: 'cc_cookie',
      domain: location.hostname,
      path: '/',
      sameSite: 'Lax',
      expiresAfterDays: 365,
    },

    guiOptions: {
      consentModal: {
        layout: 'box',
        position: 'bottom right',
        equalWeightButtons: true,
        flipButtons: false,
      },
    },

    categories: {
      necessary: {
        enabled: true,
        readOnly: true,
      },
      analytics: {
        autoClear: {
          cookies: [{ name: /^_ga/ }, { name: '_gid' }],
        },
        services: {
          ga: {
            label: 'Google Analytics',
            onAccept: () => {
              try {
                // 兼容 Vite（VITE_*）与 CRA（REACT_APP_*）两种命名
                const GA_ID_RAW =
                  (import.meta as any).env?.VITE_GOOGLE_ANALYTICS_ID ??
                  (import.meta as any).env?.REACT_APP_GOOGLE_ANALYTICS_ID ??
                  '';

                const GA_ID = String(GA_ID_RAW || '').trim();

                // ✅ 关键修复：不要对 undefined 直接 .length
                if (!GA_ID) {
                  // 没配置就直接跳过，不抛错
                  return;
                }

                loadGoogleAnalyticsOnce(GA_ID);
              } catch (err) {
                console.error('[cookie/ga] init error:', err);
              }
            },
            onReject: () => {
              // 这里可选择做清理或仅记录
            },
          },
        },
      },
    },

    language: {
      default: 'en',
      translations: {
        en: {
          consentModal: {
            title: 'We use cookies',
            description:
              'We use cookies primarily for analytics to enhance your experience. By accepting, you agree to our use of these cookies. You can manage your preferences or learn more about our cookie policy.',
            acceptAllBtn: 'Accept all',
            acceptNecessaryBtn: 'Reject all',
            footer: `
              <a href="<your-url-here>" target="_blank">Privacy Policy</a>
              <a href="<your-url-here>" target="_blank">Terms and Conditions</a>
            `,
          },
          preferencesModal: { sections: [] },
        },
      },
    },
  };

  return config;
};

export default getConfig;

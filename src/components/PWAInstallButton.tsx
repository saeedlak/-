import React, { useEffect, useState } from 'react';
import { AppWindow, CheckCircle2, ExternalLink, Laptop, Share, X } from 'lucide-react';
import { detectIOSUserAgent, resolvePWAInstallChannel } from '../utils/pwa';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isEmbeddedFrame, setIsEmbeddedFrame] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);
    setIsIOS(detectIOSUserAgent(window.navigator.userAgent));

    try {
      setIsEmbeddedFrame(window.self !== window.top);
    } catch {
      setIsEmbeddedFrame(true);
    }

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  const channel = resolvePWAInstallChannel({
    isInstalled,
    hasNativePrompt: Boolean(deferredPrompt),
    isIOS,
  });

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    isEmbeddedFrame,
    channel,
    install,
  };
}

export const PWAInstallButton: React.FC = () => {
  const { isInstalled, isIOS, isEmbeddedFrame, channel, install } =
    usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (channel === 'native-prompt') {
      const accepted = await install();
      if (!accepted) return;
      return;
    }
    setShowGuideModal(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        title="نصب به عنوان برنامه اجرایی مستقل روی دسکتاپ و موبایل (با اجرای آفلاین)"
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-teal-900 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors whitespace-nowrap shrink-0"
      >
        <AppWindow className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
        <span>نصب برنامه اجرایی</span>
      </button>

      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
        >
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-xl overflow-hidden text-right">
            <div className="px-5 py-3.5 bg-teal-50 border-b border-teal-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-teal-950">
                <Laptop className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
                <h2 id="pwa-install-guide-title" className="text-sm font-bold">
                  نصب و اجرای مستقل برنامه (آفلاین)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                aria-label="بستن راهنمای نصب"
                className="p-1 text-teal-800 hover:text-teal-950 rounded"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs text-slate-700 leading-6">
              {isIOS ? (
                <>
                  <p className="font-medium text-slate-900">
                    برای نصب برنامه روی آیفون یا آیپد (Safari):
                  </p>
                  <ol className="list-decimal list-inside space-y-1.5 text-slate-600">
                    <li className="flex items-center gap-1.5">
                      <span>۱. دکمه اشتراک‌گذاری (Share)</span>
                      <Share className="w-3.5 h-3.5 text-teal-700 inline" aria-hidden="true" />
                      <span>را در نوار پایین یا بالای مرورگر بزنید.</span>
                    </li>
                    <li>
                      ۲. گزینه <strong className="text-slate-900">Add to Home Screen</strong> را انتخاب و تایید کنید.
                    </li>
                  </ol>
                </>
              ) : (
                <>
                  <p className="font-medium text-slate-900">
                    این سامانه با فناوری برنامه مستقل (PWA) آماده نصب روی ویندوز، مک و اندروید است و پس از نصب بدون نیاز به اینترنت اجرا می‌شود:
                  </p>
                  {isEmbeddedFrame && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-md space-y-2">
                      <p className="text-amber-900 font-medium">
                        ابتدا برنامه را از داخل قاب پیش‌نمایش در یک تب مستقل مرورگر باز کنید:
                      </p>
                      <a
                        href="/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>باز کردن برنامه در پنجره مستقل</span>
                      </a>
                    </div>
                  )}
                  <ol className="space-y-1.5 text-slate-600 bg-slate-50 border border-slate-200 rounded-md p-3">
                    <li className="flex items-start gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 mt-1 shrink-0" aria-hidden="true" />
                      <span>
                        در مرورگر <strong>Chrome</strong> یا <strong>Edge</strong> روی آیکون نصب (کنار نوار آدرس) یا گزینه <strong>Install app / نصب برنامه</strong> کلیک کنید.
                      </span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 mt-1 shrink-0" aria-hidden="true" />
                      <span>
                        آیکون برنامه به صورت خودکار روی دسکتاپ و منوی Start ویندوز ایجاد شده و در پنجره مجزا و به صورت کاملاً آفلاین اجرا می‌شود.
                      </span>
                    </li>
                  </ol>
                </>
              )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors"
              >
                متوجه شدم
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

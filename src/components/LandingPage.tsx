import React from 'react';
import { ArrowRight, LockKeyhole, ShieldCheck, Sparkles, HeartHandshake, Settings } from 'lucide-react';
import { QLogo } from './QLogo';
import { LegalFooter } from './LegalFooter';
import { TeamSection } from './TeamSection';
import { useLanguage } from '../contexts/LanguageContext';

const AdvertisementVideo: React.FC = () => (
  <section
    aria-label="Q Intelligence advert"
    className="relative z-10 mx-auto w-full max-w-5xl px-4 pb-20 sm:px-6"
  >
    <div className="rounded-3xl border border-white/15 bg-white/10 p-3 shadow-2xl backdrop-blur-xl sm:p-5">
      <video
        aria-label="Q Intelligence advert"
        controls
        playsInline
        preload="metadata"
        className="aspect-video w-full rounded-2xl bg-black object-contain"
      >
        <source src="/Q%20Intelligence%20Ad%20with%20Features.mp4" type="video/mp4" />
        Your browser does not support HTML video.
      </video>
    </div>
  </section>
);

const LaunchLandingPage: React.FC = () => {
  const { t } = useLanguage();
  const trustItems = [
    { icon: ShieldCheck, title: t('landingPrivacyTitle'), text: t('landingPrivacyText') },
    { icon: HeartHandshake, title: t('landingGuidanceTitle'), text: t('landingGuidanceText') },
    { icon: LockKeyhole, title: t('landingJournalTitle'), text: t('landingJournalText') }
  ];
  const featureItems = [
    { title: t('landingConversationsTitle'), text: t('landingConversationsText') },
    { title: t('landingLifeSupportTitle'), text: t('landingLifeSupportText') },
    { title: t('landingReflectTitle'), text: t('landingReflectText') }
  ];

  return (
    <main className="q-dark-surface min-h-screen w-screen max-w-[100vw] overflow-x-hidden bg-gradient-to-br from-slate-950 via-purple-950 to-indigo-950 text-white">
      <div className="absolute top-0 left-0 w-[32rem] max-w-full h-[32rem] bg-purple-600/20 rounded-full blur-[140px] pointer-events-none" />
      <div className="absolute bottom-0 right-0 w-[28rem] max-w-full h-[28rem] bg-indigo-500/20 rounded-full blur-[130px] pointer-events-none" />

      <nav className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 pb-6 pt-32 sm:px-6 lg:pt-6">
        <div className="flex items-center gap-3">
          <QLogo size="sm" />
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-3 text-right">
          <a href="/news" className="text-xs font-semibold text-purple-100 hover:text-white">{t('landingNews')}</a>
          <a href="/roadmap" className="text-xs font-semibold text-purple-100 hover:text-white">Roadmap</a>
          <a href="https://merch.q-ai.online" target="_blank" rel="noopener noreferrer" className="rounded-full border border-fuchsia-300/40 bg-fuchsia-400/15 px-4 py-2 text-xs font-bold text-white transition hover:bg-fuchsia-400/25">Shop merchandise</a>
          <span className="hidden text-xs font-semibold text-purple-200/80 sm:inline">{t('landingNowLive')}</span>
        </div>
      </nav>

      <section className="relative z-10 mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-10 px-4 pb-20 pt-10 sm:px-6 sm:pt-16 lg:grid-cols-[1.05fr_.95fr] lg:gap-14">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/10 border border-white/15 text-xs font-semibold text-purple-100 mb-6">
            <Sparkles className="w-3.5 h-3.5 text-purple-300" />
            {t('landingReadyBadge')}
          </div>
          <h1 className="max-w-[calc(100vw-2rem)] text-3xl font-black leading-[1.05] tracking-tight sm:max-w-none sm:text-5xl lg:text-6xl xl:text-7xl">
            {t('landingLiveTitle')}
          </h1>
          <p className="mt-6 max-w-xl text-base sm:text-lg leading-relaxed text-purple-100/80">
            {t('landingLiveIntro')}
          </p>
          <div className="mt-10 flex flex-col gap-3 sm:flex-row sm:items-center sm:flex-wrap">
            <a
              href="/?view=app"
              className="inline-flex justify-center w-full sm:w-auto items-center gap-3 rounded-full bg-gradient-to-r from-fuchsia-500 via-purple-600 to-indigo-600 px-5 py-4 text-base font-bold text-white shadow-2xl shadow-purple-600/40 transition hover:shadow-purple-700/40 hover:scale-[1.01]"
            >
              {t('landingOpenQ')} <ArrowRight className="w-5 h-5" />
            </a>
            <a
              href="#features"
              className="inline-flex justify-center w-full sm:w-auto items-center rounded-full border border-white/20 bg-white/10 px-5 py-4 text-sm font-semibold text-purple-50 transition hover:bg-white/15"
            >
              {t('landingSeeInside')}
            </a>
            <a
              href="https://merch.q-ai.online"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-full items-center justify-center rounded-full border border-fuchsia-300/40 bg-fuchsia-400/15 px-5 py-4 text-sm font-bold text-white transition hover:bg-fuchsia-400/25 sm:w-auto"
            >
              Shop Q merchandise <ArrowRight className="ml-2 h-4 w-4" />
            </a>
          </div>
        </div>

        <div className="relative">
          <div className="absolute -inset-4 rounded-[2rem] bg-purple-500/20 blur-2xl" />
          <div className="relative rounded-[2rem] bg-white/10 backdrop-blur-xl border border-white/15 p-6 sm:p-8 shadow-2xl">
            <div className="flex items-center gap-3 pb-5 border-b border-white/10">
              <QLogo size="md" />
              <div>
                <div className="font-bold">{t('landingSpaceTitle')}</div>
                <div className="text-xs text-purple-200/70">{t('landingSpaceText')}</div>
              </div>
            </div>
            <div className="space-y-3 mt-6">
              {trustItems.map(({ icon: Icon, title, text }) => (
                <div key={title} className="flex items-start gap-3 p-3 rounded-2xl bg-black/10 border border-white/10">
                  <div className="p-2 rounded-xl bg-purple-500/20 text-purple-200"><Icon className="w-4 h-4" /></div>
                  <div><div className="text-sm font-bold">{title}</div><div className="text-xs text-purple-100/65 mt-0.5">{text}</div></div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <AdvertisementVideo />

      <section id="features" className="relative z-10 mx-auto w-full max-w-6xl px-4 pb-24 sm:px-6">
        <div className="grid gap-4 md:grid-cols-3">
          {featureItems.map((item) => (
            <div key={item.title} className="rounded-3xl border border-white/15 bg-white/10 p-6 backdrop-blur-xl">
              <h2 className="text-lg font-semibold">{item.title}</h2>
              <p className="mt-2 text-sm leading-6 text-purple-100/75">{item.text}</p>
            </div>
          ))}
        </div>
      </section>

      <TeamSection />

      <LegalFooter />
    </main>
  );
};

const MaintenanceLandingPage: React.FC = () => (
  <main className="q-dark-surface min-h-screen w-screen max-w-[100vw] overflow-x-hidden bg-gradient-to-br from-slate-950 via-purple-950 to-indigo-950 text-white">
    <div className="absolute left-0 top-0 h-[32rem] w-[32rem] max-w-full rounded-full bg-purple-600/20 blur-[140px] pointer-events-none" />
    <div className="absolute bottom-0 right-0 h-[28rem] w-[28rem] max-w-full rounded-full bg-indigo-500/20 blur-[130px] pointer-events-none" />

    <nav className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 pb-6 pt-32 sm:px-6 lg:pt-6">
      <QLogo size="sm" />
      <a href="https://merch.q-ai.online" target="_blank" rel="noopener noreferrer" className="rounded-full border border-fuchsia-300/40 bg-fuchsia-400/15 px-4 py-2 text-xs font-bold text-white transition hover:bg-fuchsia-400/25">Shop merchandise</a>
    </nav>

    <section className="relative z-10 mx-auto max-w-4xl px-4 pb-10 pt-16 text-center sm:px-6 sm:pt-24">
      <div className="rounded-3xl border border-white/15 bg-white/10 p-8 shadow-2xl backdrop-blur-xl sm:p-12">
        <h1 className="text-3xl font-black tracking-tight sm:text-5xl">
          Q Intelligence is under maintenance
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-purple-100/80 sm:text-lg">
          We’re making improvements and will be back soon. Thank you for your patience.
        </p>
        <a href="https://merch.q-ai.online" target="_blank" rel="noopener noreferrer" className="mt-7 inline-flex min-h-12 items-center justify-center rounded-full bg-fuchsia-500 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-fuchsia-950/30 transition hover:bg-fuchsia-400">Shop Q merchandise <ArrowRight className="ml-2 h-4 w-4" /></a>
      </div>
    </section>

    <AdvertisementVideo />
    <LegalFooter />
  </main>
);

export const LandingPage: React.FC<{ launchEnabled: boolean }> = ({ launchEnabled }) => {
  const { t } = useLanguage();

  return (
    <>
      {launchEnabled ? <LaunchLandingPage /> : <MaintenanceLandingPage />}
      <a
        href="/crm"
        className="fixed right-4 top-20 z-40 inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-white/15 bg-slate-900/80 p-3 text-white shadow-lg backdrop-blur transition hover:bg-slate-800"
        aria-label={t('openStaffCrm')}
      >
        <Settings className="h-5 w-5" />
      </a>
    </>
  );
};

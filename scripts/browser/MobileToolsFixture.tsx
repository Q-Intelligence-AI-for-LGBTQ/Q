import React, { useState } from 'react';
import { Navbar, type ActiveTab } from '../../src/components/Navbar';
import { MobileDisclosure } from '../../src/components/MobileDisclosure';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import { LanguageProvider } from '../../src/contexts/LanguageContext';

export function MobileToolsFixture() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('guides');
  const noop = () => {};
  return <ThemeProvider><LanguageProvider>
    <Navbar activeTab={activeTab} setActiveTab={setActiveTab} syncStatus={{}} onOpenCrisis={noop} onOpenBackup={noop} onOpenSecurity={noop} onLockNow={noop} isLockEnabled={false} currentUser={{}} onOpenAuth={noop} onOpenSubscription={noop} onSignOut={noop} />
    <main className="space-y-4 p-4"><h1>Mobile tools fixture: {activeTab}</h1>
      {['Life Guide example', 'Guided programme example', 'Peer Knowledge example'].map(title => <MobileDisclosure key={title} title={title} className="rounded-xl border bg-white p-4">
        <p>{title} content</p><label>{title} draft<input /></label>
      </MobileDisclosure>)}
    </main>
  </LanguageProvider></ThemeProvider>;
}

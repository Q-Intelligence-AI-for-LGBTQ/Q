import React from 'react';

export function LaunchAvailabilityNotice({ error, retry }: { error: string; retry: () => void }) {
  return <main className="grid min-h-dvh place-items-center bg-slate-50 p-6 text-slate-950">
    <div className="w-full max-w-md rounded-2xl border border-slate-300 bg-white p-6 shadow-sm">
      <h1 className="text-xl font-bold">Checking app availability</h1>
      {error ? <><p role="alert" className="mt-4 text-sm leading-6">{error}</p><button type="button" onClick={retry} className="mt-4 min-h-12 rounded-lg bg-violet-800 px-4 py-3 font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-700">Try again</button><a href="/crm" className="mt-4 block w-fit py-3 text-sm underline">Staff sign-in</a></>
        : <><progress aria-label="Checking app availability" className="mt-5 w-full" /><p className="mt-3 text-sm leading-6">Please wait while Q checks whether the app is available.</p></>}
    </div>
  </main>;
}

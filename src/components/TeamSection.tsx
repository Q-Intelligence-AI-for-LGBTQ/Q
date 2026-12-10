import React from 'react';
import { businessIdentity } from '../shared/businessIdentity';

export const TeamSection: React.FC = () => (
  <section aria-labelledby="meet-the-team-title" className="relative z-10 mx-auto w-full max-w-6xl px-4 pb-24 sm:px-6">
    <div className="mb-8 text-center">
      <p className="text-xs font-bold uppercase tracking-[0.2em] text-violet-300">The people behind Q</p>
      <h2 id="meet-the-team-title" className="mt-2 text-3xl font-black tracking-tight text-white sm:text-4xl">Meet the team</h2>
      <p className="mx-auto mt-3 max-w-2xl text-sm leading-6 text-purple-100/75 sm:text-base">
        Our team brings together leadership, technology, communications and customer care.
      </p>
    </div>

    <div className="grid grid-cols-1 gap-5 sm:grid-cols-6">
      {businessIdentity.team.map((person, index) => (
        <article
          key={person.name}
          className={`overflow-hidden rounded-3xl border border-white/15 bg-white/[0.06] p-5 text-center shadow-xl shadow-black/15 backdrop-blur-sm ${index < 2 ? 'sm:col-span-3' : 'sm:col-span-2'}`}
        >
          <div className="mx-auto h-44 w-44 overflow-hidden rounded-full border-4 border-white/20 bg-gradient-to-br from-violet-500/30 to-indigo-500/20 shadow-lg shadow-violet-950/30">
            {person.photo ? (
              <img
                src={person.photo}
                alt={`Portrait of ${person.name}`}
                loading="lazy"
                className="h-full w-full rounded-full object-cover object-center"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-3xl font-bold text-violet-100" aria-hidden="true">
                {person.name.split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase()}
              </div>
            )}
          </div>
          <h3 className="mt-5 text-lg font-bold text-white">{person.name}</h3>
          <p className="mt-1 text-sm font-semibold leading-6 text-violet-200">{person.role}</p>
        </article>
      ))}
    </div>
  </section>
);

'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { Icon } from '@/components/ui/Icon';

// Beranda ad slider. Slides point at features of this app only: no offer, price or date is invented (koperasi promotions have
// no data source yet). When a banner source exists, replace AD_SLIDES with its rows; the component only needs these fields.
type AdTone = 'sun' | 'night' | 'sky' | 'coral';
type AdArtName = 'bag' | 'bolt' | 'shu' | 'card';
export type AdSlide = { id: string; tone: AdTone; kicker: string; title: [string, string]; copy: string; cta: string; href: string; art: AdArtName };

const AD_SLIDES: AdSlide[] = [
  { id: 'belanja', tone: 'sun', kicker: 'Belanja di S-MART', title: ['Kebutuhan harian,', 'dekat di koperasi.'], copy: 'Lihat katalog Toko S-MART TB2.', cta: 'Buka katalog', href: '/belanja', art: 'bag' },
  { id: 'ppob', tone: 'night', kicker: 'Isi ulang & tagihan', title: ['Token listrik', 'sampai pulsa.'], copy: 'Kebutuhan harian, tinggal pilih.', cta: 'Pilih layanan', href: '/layanan/token', art: 'bolt' },
  { id: 'shu', tone: 'sky', kicker: 'Info koperasi', title: ['Cek SHU', 'tahunan kamu.'], copy: 'Rincian jasa modal dan jasa usaha.', cta: 'Lihat SHU', href: '/shu', art: 'shu' },
  { id: 'kredit', tone: 'coral', kicker: 'Kredit toko', title: ['Belanja dulu,', 'bayar nanti.'], copy: 'Dibayar lewat potongan payroll.', cta: 'Lihat saldo', href: '/saldo', art: 'card' },
];
const DARK: Record<AdTone, boolean> = { sun: false, night: true, sky: true, coral: false };
const SWIPE = 48;

const reducedQuery = '(prefers-reduced-motion: reduce)';
function useReducedMotion() {
  return useSyncExternalStore((cb) => {
    const m = matchMedia(reducedQuery); m.addEventListener('change', cb);
    return () => m.removeEventListener('change', cb);
  }, () => matchMedia(reducedQuery).matches, () => false);
}

type Hold = 'hover' | 'focus' | 'drag' | 'offscreen' | 'hidden';

export function AdCarousel({ slides = AD_SLIDES }: { slides?: AdSlide[] }) {
  const count = slides.length;
  const [index, setIndex] = useState(0);
  const [userPaused, setUserPaused] = useState(false);
  const [holds, setHolds] = useState<Record<Hold, boolean>>({ hover: false, focus: false, drag: false, offscreen: false, hidden: false });
  const reduced = useReducedMotion();
  const viewport = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef({ active: false, startX: 0, dx: 0, moved: false });

  const hold = useCallback((k: Hold, v: boolean) => setHolds((h) => (h[k] === v ? h : { ...h, [k]: v })), []);
  const go = useCallback((i: number) => setIndex(((i % count) + count) % count), [count]);
  const autoplay = !reduced && !userPaused;
  const paused = !autoplay || Object.values(holds).some(Boolean);

  // Stop advancing while the slider is off screen or the tab is hidden.
  useEffect(() => {
    const el = viewport.current; if (!el) return;
    const io = new IntersectionObserver(([e]) => hold('offscreen', !e.isIntersecting), { threshold: 0.4 });
    io.observe(el);
    const vis = () => hold('hidden', document.hidden);
    document.addEventListener('visibilitychange', vis);
    return () => { io.disconnect(); document.removeEventListener('visibilitychange', vis); };
  }, [hold]);

  const place = (offsetPx = 0) => {
    if (track.current) track.current.style.transform = `translate3d(calc(${-index * 100}% + ${offsetPx}px), 0, 0)`;
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.ad-ui')) return;
    drag.current = { active: true, startX: e.clientX, dx: 0, moved: false };
    track.current?.classList.add('is-dragging');
    hold('drag', true);
    const move = (ev: globalThis.PointerEvent) => {
      const d = drag.current; if (!d.active) return;
      d.dx = ev.clientX - d.startX;
      if (Math.abs(d.dx) > 6) d.moved = true;
      const atEdge = (index === 0 && d.dx > 0) || (index === count - 1 && d.dx < 0);
      place(atEdge ? d.dx * 0.35 : d.dx);
    };
    const end = (ev: globalThis.PointerEvent) => {
      const d = drag.current; d.active = false;
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      track.current?.classList.remove('is-dragging');
      hold('drag', false);
      const next = index + (d.dx < 0 ? 1 : -1);
      if (ev.type === 'pointerup' && Math.abs(d.dx) > SWIPE && next >= 0 && next < count) go(next); else place();
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  };
  // A swipe that ends on the CTA must not open it.
  const onClickCapture = (e: MouseEvent) => { if (drag.current.moved) { e.preventDefault(); e.stopPropagation(); drag.current.moved = false; } };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); go(index + (e.key === 'ArrowRight' ? 1 : -1)); }
  };

  return (
    <section className="ad" aria-roledescription="carousel" aria-label="Info dan layanan koperasi" data-dark={DARK[slides[index].tone] || undefined} data-paused={paused || undefined}>
      <div className="ad-viewport" ref={viewport} onPointerDown={onPointerDown} onClickCapture={onClickCapture} onKeyDown={onKeyDown}
        onPointerEnter={(e) => { if (e.pointerType === 'mouse') hold('hover', true); }} onPointerLeave={() => hold('hover', false)}
        onFocus={() => hold('focus', true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) hold('focus', false); }}>
        <div className="ad-track" ref={track} style={{ transform: `translate3d(${-index * 100}%, 0, 0)` }} aria-live={paused ? 'polite' : 'off'}>
          {slides.map((s, i) => (
            <article key={s.id} className={`ad-slide ad-${s.tone}${i === index ? ' is-active' : ''}`} role="group" aria-roledescription="slide"
              aria-label={`${i + 1} dari ${count}: ${s.title.join(' ')}`} aria-hidden={i !== index} inert={i !== index}>
              <span className="ad-blob ad-blob-1" aria-hidden="true" /><span className="ad-blob ad-blob-2" aria-hidden="true" /><span className="ad-dots" aria-hidden="true" />
              <div className="ad-copy">
                <span className="ad-kicker"><i aria-hidden="true" />{s.kicker}</span>
                <h3 className="ad-title">{s.title[0]}<br />{s.title[1]}</h3>
                <p className="ad-sub">{s.copy}</p>
                <Link className="ad-cta" href={s.href} draggable={false}>{s.cta} <Icon name="arrowRight" /></Link>
              </div>
              <div className="ad-art" aria-hidden="true"><div className="ad-float"><AdArt name={s.art} /></div></div>
            </article>
          ))}
        </div>
        <div className="ad-ui">
          <div className="ad-progress" role="group" aria-label="Pilih slide">
            {slides.map((s, i) => (
              <button key={s.id} type="button" className={`ad-seg${i < index ? ' is-done' : ''}${i === index ? ' is-current' : ''}`}
                aria-label={`Tampilkan slide ${i + 1}`} aria-current={i === index || undefined} onClick={() => go(i)}>
                <span>{i === index ? <b key={index} onAnimationEnd={() => go(index + 1)} /> : <b />}</span>
              </button>
            ))}
          </div>
          <span className="ad-count" aria-hidden="true">{index + 1}/{count}</span>
          {reduced ? null : (
            <button type="button" className="ad-pause" aria-label={userPaused ? 'Putar slide otomatis' : 'Jeda slide otomatis'} onClick={() => setUserPaused((p) => !p)}>
              <span>{userPaused
                ? <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M3 1.6v8.8a.6.6 0 0 0 .9.5l7-4.4a.6.6 0 0 0 0-1L3.9 1.1a.6.6 0 0 0-.9.5Z" /></svg>
                : <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><rect x="2" y="1.5" width="2.6" height="9" rx="1" /><rect x="7.4" y="1.5" width="2.6" height="9" rx="1" /></svg>}
              </span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function AdArt({ name }: { name: AdArtName }) {
  const common = { viewBox: '0 0 124 124', fill: 'none', focusable: 'false' as const };
  switch (name) {
    case 'bag': return (
      <svg {...common}>
        <circle cx="62" cy="66" r="50" fill="#FFF6D6" opacity=".7" />
        <path d="M26 50h72l6 56H20Z" fill="#0B3D91" />
        <path d="M44 52V39a18 18 0 0 1 36 0v13" stroke="#0B3D91" strokeWidth="7" strokeLinecap="round" />
        <path d="M44 52v6m36-6v6" stroke="#fff" strokeWidth="5" strokeLinecap="round" />
        <path d="m45 80 11 11 22-24" stroke="#fff" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
        <path className="ad-twinkle" d="M104 14l3 8 8 3-8 3-3 8-3-8-8-3 8-3Z" fill="#C24B25" />
        <circle className="ad-spin" cx="16" cy="40" r="9" fill="#FFC400" stroke="#B88A00" strokeWidth="2" />
      </svg>
    );
    case 'bolt': return (
      <svg {...common}>
        <defs><radialGradient id="ad-bolt-bg" cx=".4" cy=".35" r=".7"><stop offset="0" stopColor="#2E63C6" /><stop offset="1" stopColor="#123A86" /></radialGradient></defs>
        <circle className="ad-ring" cx="62" cy="62" r="40" stroke="#FFC400" strokeWidth="2" />
        <circle className="ad-ring ad-ring-2" cx="62" cy="62" r="40" stroke="#FFC400" strokeWidth="2" />
        <circle cx="62" cy="62" r="40" fill="url(#ad-bolt-bg)" />
        <path d="m68 30-24 36h17l-4 28 26-38H65l3-26Z" fill="#FFC400" stroke="#FFE58A" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="104" cy="28" r="4" fill="#FFC400" /><circle cx="18" cy="90" r="3" fill="#9DB8EA" /><circle cx="110" cy="94" r="2.5" fill="#fff" />
      </svg>
    );
    case 'shu': return (
      <svg {...common}>
        <circle cx="58" cy="56" r="40" fill="#fff" />
        <path d="M58 56V16a40 40 0 0 1 38.6 29.6Z" fill="#FFC400" />
        <path d="M58 56l38.6-10.4A40 40 0 0 1 82 88Z" fill="#A8C9FF" />
        <circle cx="58" cy="56" r="14" fill="#0B3D91" />
        <g transform="translate(88 92)">
          <ellipse cx="0" cy="12" rx="17" ry="6" fill="#B88A00" /><rect x="-17" y="0" width="34" height="12" fill="#FFC400" /><ellipse cx="0" cy="0" rx="17" ry="6" fill="#FFD84D" />
          <ellipse cx="0" cy="-4" rx="17" ry="6" fill="#B88A00" /><rect x="-17" y="-16" width="34" height="12" fill="#FFC400" /><ellipse cx="0" cy="-16" rx="17" ry="6" fill="#FFE58A" />
        </g>
      </svg>
    );
    case 'card': return (
      <svg {...common}>
        <path d="M34 18h52v86l-8-5-9 5-9-5-9 5-9-5-8 5Z" fill="#fff" />
        <path d="M44 36h32M44 48h24M44 60h28" stroke="#E7B190" strokeWidth="5" strokeLinecap="round" />
        <g transform="rotate(-12 70 78)"><rect x="36" y="62" width="70" height="44" rx="10" fill="#0B3D91" /><rect x="36" y="72" width="70" height="8" fill="#0A1F44" /><rect x="46" y="88" width="20" height="8" rx="3" fill="#FFC400" /><circle cx="92" cy="92" r="5" fill="#A8C9FF" /></g>
      </svg>
    );
  }
}

import { useEffect, useMemo, useRef } from 'react';
import {
  ENVELOPE_ASPECT_RATIO,
  createInitialEnvelopes,
  stepEnvelope,
  type EnvelopeParticle,
  type PointerState,
} from '../utils/windPhysics';

const ENVELOPE_COUNT = 12;
const DISTANT_BLADE_ANGLES = [0, 120, 240];
const MAIN_BLADE_ANGLES = [0, 90, 180, 270];

function getViewportSize() {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 720 };
  }
  return { width: window.innerWidth, height: window.innerHeight };
}

export function WindmillLandscape() {
  const elementRefs = useRef<Array<HTMLDivElement | null>>([]);
  const pointerRef = useRef<PointerState>({ x: 0, y: 0, active: false });

  const initialEnvelopes = useMemo(() => {
    const { width, height } = getViewportSize();
    return createInitialEnvelopes(ENVELOPE_COUNT, width, height);
  }, []);

  const particlesRef = useRef<EnvelopeParticle[]>(initialEnvelopes);

  useEffect(() => {
    const size = getViewportSize();
    let width = size.width;
    let height = size.height;

    const applyTransforms = () => {
      const list = particlesRef.current;
      for (let i = 0; i < list.length; i += 1) {
        const el = elementRefs.current[i];
        const p = list[i];
        if (!el || !p) {
          continue;
        }
        el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0) rotate(${p.rotation.toFixed(1)}deg)`;
      }
    };

    applyTransforms();

    const reducedMotionQuery = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    );
    if (reducedMotionQuery.matches) {
      return;
    }

    let frameId = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    let running = !document.hidden;

    const tick = (now: number) => {
      if (!running) {
        return;
      }
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      elapsed += dt;

      const list = particlesRef.current;
      const pointer = pointerRef.current;
      for (let i = 0; i < list.length; i += 1) {
        list[i] = stepEnvelope(list[i], pointer, dt, elapsed, width, height);
      }
      applyTransforms();
      frameId = window.requestAnimationFrame(tick);
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') {
        return;
      }
      pointerRef.current = {
        x: event.clientX,
        y: event.clientY,
        active: true,
      };
    };

    const handlePointerLeave = () => {
      pointerRef.current.active = false;
    };

    const handleResize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        running = false;
        window.cancelAnimationFrame(frameId);
      } else if (!running) {
        running = true;
        lastTime = performance.now();
        frameId = window.requestAnimationFrame(tick);
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.addEventListener('pointerleave', handlePointerLeave);
    window.addEventListener('blur', handlePointerLeave);
    window.addEventListener('resize', handleResize, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);

    if (running) {
      frameId = window.requestAnimationFrame(tick);
    }

    return () => {
      running = false;
      window.cancelAnimationFrame(frameId);
      window.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerleave', handlePointerLeave);
      window.removeEventListener('blur', handlePointerLeave);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  return (
    <div className="landscape-backdrop" aria-hidden="true">
      <svg
        className="landscape-svg"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMax slice"
        role="presentation"
      >
        <defs>
          <linearGradient id="sm-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#e8f3fc" />
            <stop offset="52%" stopColor="#d4e9f8" />
            <stop offset="100%" stopColor="#c0def4" />
          </linearGradient>
          <radialGradient id="sm-morning-light" cx="18%" cy="16%" r="55%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.65" />
            <stop offset="65%" stopColor="#f0f8ff" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#e8f3fc" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="sm-hill-far" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#bddaf0" />
            <stop offset="100%" stopColor="#a7cce8" />
          </linearGradient>
          <linearGradient id="sm-hill-mid" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#9ec5e3" />
            <stop offset="100%" stopColor="#84b2d6" />
          </linearGradient>
          <linearGradient id="sm-hill-near" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#81b0d5" />
            <stop offset="100%" stopColor="#699bc5" />
          </linearGradient>
          <linearGradient id="sm-tower-main" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#5d8cb5" />
            <stop offset="55%" stopColor="#4c7aa3" />
            <stop offset="100%" stopColor="#3d678d" />
          </linearGradient>
        </defs>

        <rect width="1440" height="900" fill="url(#sm-sky)" />
        <rect width="1440" height="900" fill="url(#sm-morning-light)" />

        <path
          className="wind-stream wind-stream-a"
          d="M-80 265 C180 220, 390 295, 680 250 S1120 190, 1520 238"
        />
        <path
          className="wind-stream wind-stream-b"
          d="M-120 420 C210 385, 480 445, 790 400 S1200 355, 1540 392"
        />
        <path
          className="wind-stream wind-stream-c"
          d="M-60 555 C240 520, 520 568, 860 532 S1240 495, 1500 528"
        />

        <path
          d="M0 648 C220 598, 430 626, 690 662 C950 698, 1210 620, 1440 640 L1440 900 L0 900 Z"
          fill="url(#sm-hill-far)"
        />

        <g className="windmill-distant" transform="translate(215 612)">
          <path d="M-3 0 L-1.2 -72 L1.2 -72 L3 0 Z" fill="#8bb4d6" />
          <g transform="translate(0 -72)">
            <g className="windmill-rotor windmill-rotor-slow">
              {DISTANT_BLADE_ANGLES.map((angle) => (
                <path
                  key={angle}
                  d="M0 0 L-2.5 -44 L0.8 -46 L2.2 0 Z"
                  fill="#9bc0de"
                  transform={`rotate(${angle})`}
                />
              ))}
              <circle cx="0" cy="0" r="3" fill="#77a3c8" />
            </g>
          </g>
        </g>

        <path
          d="M0 725 C280 680, 560 725, 860 676 C1060 644, 1230 606, 1440 668 L1440 900 L0 900 Z"
          fill="url(#sm-hill-mid)"
        />

        <g className="windmill-main" transform="translate(1152 632)">
          <path
            d="M-19 2 L-9.5 -164 L9.5 -164 L19 2 Z"
            fill="url(#sm-tower-main)"
          />
          <path d="M-11 -162 C-11 -175, 11 -175, 11 -162 Z" fill="#3a6388" />
          <path
            d="M-4.5 2 L-4.5 -13 C-4.5 -16.5, 4.5 -16.5, 4.5 -13 L4.5 2 Z"
            fill="#d9ecfa"
            opacity="0.72"
          />
          <g transform="translate(0 -158)">
            <g className="windmill-rotor windmill-rotor-main">
              {MAIN_BLADE_ANGLES.map((angle) => (
                <g key={angle} transform={`rotate(${angle})`}>
                  <rect
                    x="-1.5"
                    y="-108"
                    width="3"
                    height="108"
                    rx="1.5"
                    fill="#2f5679"
                  />
                  <path
                    d="M1.5 -102 L14 -100 L11 -30 L1.5 -26 Z"
                    fill="#f4f9fe"
                    opacity="0.88"
                  />
                </g>
              ))}
              <circle cx="0" cy="0" r="6" fill="#2f5679" />
              <circle cx="0" cy="0" r="2.2" fill="#e8f3fc" />
            </g>
          </g>
        </g>

        <path
          d="M0 785 C310 738, 630 818, 960 762 C1170 726, 1320 718, 1440 742 L1440 900 L0 900 Z"
          fill="url(#sm-hill-near)"
        />
      </svg>

      <div className="floating-envelopes">
        {initialEnvelopes.map((env, index) => (
          <div
            key={index}
            ref={(el) => {
              elementRefs.current[index] = el;
            }}
            className="floating-envelope"
            style={{
              width: `${env.size}px`,
              height: `${Math.round(env.size * ENVELOPE_ASPECT_RATIO)}px`,
              opacity: env.opacity,
              transform: `translate3d(${env.x}px, ${env.y}px, 0) rotate(${env.rotation}deg)`,
            }}
          >
            <svg viewBox="0 0 28 20" fill="none" xmlns="http://www.w3.org/2000/svg">
              <rect
                x="1"
                y="1"
                width="26"
                height="18"
                rx="3.2"
                fill="none"
                stroke="#4d82b0"
                strokeWidth="1.5"
              />
              <path
                d="M2.2 3.2 L14 11.4 L25.8 3.2"
                stroke="#4d82b0"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Ilustraciones de la bienvenida. SVG propio, sin dependencias.
 * Paleta tomada del logo de belo Business (violeta #5302EB, menta #12F5AE) y de
 * los tokens de la app. No muestran cifras ni tipos de cambio: los importes son
 * barras abstractas, para no presentar valores ficticios como reales.
 * Las animaciones (clases onb-*) solo corren en la diapositiva activa.
 */
import type { CSSProperties, ReactNode } from "react";

const C = {
  violet: "#5302EB",
  violetInk: "#4A13A8",
  tint: "#F6F1FE",
  soft: "#EFE8FC",
  line: "#DCCCF7",
  lilac: "#B9A6F0",
  mint: "#12F5AE",
  mintInk: "#0B8F66",
  ink: "#14161A",
  trouser: "#262A33",
  gray: "#E3E6EA",
  gray2: "#C9CED6",
  white: "#FFFFFF",
  skin: "#EDBE9C",
  skinShade: "#D99F7A",
} as const;

const FONT = "var(--font-inter), system-ui, sans-serif";

function d(ms: number): CSSProperties {
  return { animationDelay: `${ms}ms` };
}

function Frame({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 560 360"
      role="img"
      aria-label={label}
      className="onb-art"
      style={{ fontFamily: FONT }}
    >
      <defs>
        <filter id={`${id}-shadow`} x="-20%" y="-20%" width="140%" height="160%">
          <feDropShadow dx="0" dy="10" stdDeviation="12" floodColor="#14161A" floodOpacity="0.08" />
        </filter>
        <filter id={`${id}-soft`} x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="0" dy="4" stdDeviation="6" floodColor="#14161A" floodOpacity="0.07" />
        </filter>
      </defs>
      {/* Fondo común: el mismo halo violeta suave en las cuatro escenas. */}
      <circle cx="300" cy="180" r="158" fill={C.soft} />
      <circle cx="300" cy="180" r="118" fill={C.tint} />
      <ellipse cx="280" cy="338" rx="210" ry="10" fill="#14161A" opacity="0.05" />
      {children}
    </svg>
  );
}

/** Persona emprendedora, mismo trazo en las cuatro escenas. Origen: entre los pies. */
function Person({
  x,
  y,
  scale = 1,
  flip = false,
  jacket = C.violet,
  gesture = "point",
}: {
  x: number;
  y: number;
  scale?: number;
  flip?: boolean;
  jacket?: string;
  gesture?: "point" | "tap" | "phone" | "present";
}) {
  const arm =
    gesture === "point"
      ? { d: "M22,-170 Q46,-160 66,-176", hand: [70, -178] }
      : gesture === "tap"
        ? { d: "M22,-170 Q48,-150 62,-140", hand: [66, -137] }
        : gesture === "present"
          ? { d: "M22,-170 Q50,-176 68,-196", hand: [71, -200] }
          : { d: "M22,-170 Q34,-140 18,-132", hand: [14, -134] };
  return (
    <g transform={`translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})`}>
      {/* piernas y calzado */}
      <rect x="-17" y="-112" width="14" height="108" rx="7" fill={C.trouser} />
      <rect x="3" y="-112" width="14" height="108" rx="7" fill={C.trouser} />
      <ellipse cx="-10" cy="-4" rx="13" ry="5.5" fill={C.ink} />
      <ellipse cx="14" cy="-4" rx="13" ry="5.5" fill={C.ink} />
      {/* brazo trasero */}
      <path d="M-24,-170 Q-34,-138 -27,-112" stroke={C.violetInk} strokeWidth="13" strokeLinecap="round" fill="none" />
      <circle cx="-27" cy="-108" r="6.5" fill={C.skinShade} />
      {/* torso */}
      <path d="M-29,-106 Q-33,-168 -17,-184 L17,-184 Q33,-168 29,-106 Z" fill={jacket} />
      <path d="M-8,-184 L0,-168 L8,-184 Z" fill={C.white} />
      <rect x="-5.5" y="-196" width="11" height="14" rx="4" fill={C.skinShade} />
      {/* cabeza */}
      <circle cx="0" cy="-214" r="21" fill={C.skin} />
      <path d="M-22,-212 Q-24,-240 1,-241 Q24,-241 22,-216 Q12,-229 -3,-226 Q-15,-223 -18,-202 Z" fill={C.ink} />
      <circle cx="10" cy="-212" r="2" fill={C.ink} />
      {/* brazo delantero con el gesto de cada escena */}
      <path d={arm.d} stroke={jacket} strokeWidth="13" strokeLinecap="round" fill="none" />
      {gesture === "phone" ? (
        <rect x="6" y="-152" width="16" height="26" rx="4" fill={C.ink} transform="rotate(-8 14 -139)" />
      ) : null}
      <circle cx={arm.hand[0]} cy={arm.hand[1]} r="7" fill={C.skin} />
    </g>
  );
}

function Card({ id, x, y, w, h, children }: { id: string; x: number; y: number; w: number; h: number; children?: ReactNode }) {
  return (
    <g filter={`url(#${id}-shadow)`}>
      <rect x={x} y={y} width={w} height={h} rx="18" fill={C.white} />
      {children}
    </g>
  );
}

function Chip({
  id,
  x,
  y,
  w,
  label,
  icon,
  delay,
}: {
  id: string;
  x: number;
  y: number;
  w: number;
  label: string;
  icon: ReactNode;
  delay: number;
}) {
  return (
    <g className="onb-rise" style={d(delay)}>
      <g className="onb-float" style={d(delay + 600)}>
        <g filter={`url(#${id}-soft)`}>
          <rect x={x} y={y} width={w} height="44" rx="14" fill={C.white} />
        </g>
        <g transform={`translate(${x + 22} ${y + 22})`}>{icon}</g>
        <text x={x + 42} y={y + 19} fontSize="11" fontWeight="600" fill={C.ink}>
          {label}
        </text>
        <rect className="onb-breathe" style={d(delay + 900)} x={x + 42} y={y + 26} width={w - 58} height="6" rx="3" fill={C.gray} />
      </g>
    </g>
  );
}

function IconCircle({ fill, children }: { fill: string; children: ReactNode }) {
  return (
    <g>
      <circle r="12" fill={fill} />
      {children}
    </g>
  );
}

const ArrowUp = <path d="M0,5 L0,-5 M-4,-1 L0,-5 L4,-1" stroke={C.ink} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />;
const Lock = (
  <g fill="none" stroke={C.white} strokeWidth="2" strokeLinecap="round">
    <rect x="-5" y="-1" width="10" height="7" rx="2" fill={C.white} stroke="none" />
    <path d="M-3,-1 L-3,-4 Q0,-8 3,-4 L3,-1" />
  </g>
);
const Check = (color: string) => (
  <path d="M-5,0 L-1.5,3.5 L5,-3.5" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
);
const Shield = (fill: string) => (
  <path d="M0,-10 L8,-7 L8,0 Q8,7 0,10 Q-8,7 -8,0 L-8,-7 Z" fill={fill} />
);

// ---------------------------------------------------------------------------

export function ArtControl() {
  const id = "onb1";
  return (
    <Frame id={id} label="Persona que revisa un panel con ingresos, reservas y saldo disponible">
      <Card id={id} x={214} y={74} w={276} h={206}>
        <rect x="238" y="98" width="86" height="8" rx="4" fill={C.gray} />
        <rect className="onb-breathe" style={d(300)} x="238" y="116" width="150" height="18" rx="9" fill={C.ink} opacity="0.88" />
        {/* barra de distribución */}
        <rect x="238" y="152" width="228" height="12" rx="6" fill={C.gray} />
        <rect className="onb-grow-x" style={d(350)} x="238" y="152" width="96" height="12" rx="6" fill={C.violet} />
        <rect className="onb-grow-x" style={d(550)} x="330" y="152" width="58" height="12" fill={C.lilac} />
        <rect className="onb-grow-x" style={d(750)} x="386" y="152" width="80" height="12" rx="6" fill={C.mint} />
        {[0, 1, 2].map((i) => (
          <g key={i} className="onb-rise" style={d(900 + i * 120)}>
            <circle cx={244 + i * 78} cy="184" r="4" fill={[C.violet, C.lilac, C.mint][i]} />
            <rect x={252 + i * 78} y="181" width="52" height="6" rx="3" fill={C.gray} />
          </g>
        ))}
        {/* tendencia */}
        <path d="M238,262 L274,248 L306,252 L342,232 L378,238 L414,214 L466,206 L466,268 L238,268 Z" fill={C.tint} className="onb-rise" style={d(1000)} />
        <path className="onb-draw" style={d(900)} pathLength={1} d="M238,262 L274,248 L306,252 L342,232 L378,238 L414,214 L466,206" stroke={C.violet} strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </Card>
      <Chip id={id} x={360} y={26} w={132} label="Ingresos" icon={<IconCircle fill={C.mint}>{ArrowUp}</IconCircle>} delay={150} />
      <Chip id={id} x={444} y={190} w={110} label="Reservas" icon={<IconCircle fill={C.violet}>{Lock}</IconCircle>} delay={450} />
      <Chip id={id} x={262} y={292} w={140} label="Disponible" icon={<IconCircle fill={C.tint}>{Check(C.violet)}</IconCircle>} delay={750} />
      <Person x={126} y={332} gesture="point" />
    </Frame>
  );
}

export function ArtPayments() {
  const id = "onb2";
  const rows = [
    { y: 112, color: C.violet },
    { y: 160, color: C.mint },
    { y: 208, color: C.lilac },
  ];
  return (
    <Frame id={id} label="Persona que aprueba una propuesta de pagos validada">
      <Card id={id} x={128} y={58} w={286} h={256}>
        <rect x="152" y="82" width="96" height="8" rx="4" fill={C.gray} />
        {/* validación de reglas */}
        <g transform="translate(386 86)">
          <g className="onb-activate" style={d(1100)}>{Shield(C.violet)}</g>
          <g className="onb-pop" style={d(1250)}>{Check(C.white)}</g>
        </g>
        {rows.map((r, i) => (
          <g key={r.y} className="onb-slide-in" style={d(250 + i * 220)}>
            <rect x="148" y={r.y - 18} width="246" height="38" rx="12" fill={C.tint} />
            <circle cx="170" cy={r.y + 1} r="11" fill={r.color} />
            <rect x="190" y={r.y - 6} width="82" height="7" rx="3.5" fill={C.ink} opacity="0.8" />
            <rect x="190" y={r.y + 6} width="52" height="5" rx="2.5" fill={C.gray2} />
            <rect x="322" y={r.y - 3} width="44" height="9" rx="4.5" fill={C.ink} opacity="0.85" />
            <g transform={`translate(381 ${r.y + 1})`}>
              <g className="onb-pop" style={d(800 + i * 140)}>
                <circle r="7" fill={C.mint} />
                <path d="M-3,0 L-1,2.2 L3,-2.2" stroke={C.ink} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
              </g>
            </g>
          </g>
        ))}
        {/* botón de aprobación */}
        <rect x="148" y="258" width="246" height="36" rx="11" fill={C.violet} />
        <rect x="226" y="273" width="90" height="7" rx="3.5" fill={C.white} opacity="0.9" />
      </Card>
      {/* confirmación humana */}
      <Person x={486} y={332} flip gesture="tap" jacket={C.ink} />
      <g transform="translate(140 284)">
        <circle className="onb-ring" style={d(1200)} r="30" fill="none" stroke={C.mint} strokeWidth="2" />
        <g className="onb-pop" style={d(1000)}>
          <circle r="22" fill={C.mint} stroke={C.white} strokeWidth="4" />
          <path className="onb-draw onb-draw-fast" style={d(1150)} pathLength={1} d="M-9,0 L-3,6 L10,-7" stroke={C.ink} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </g>
      </g>
    </Frame>
  );
}

export function ArtFx() {
  const id = "onb3";
  const locals = [
    { code: "PEN", x: 78, y: 118 },
    { code: "ARS", x: 64, y: 196 },
    { code: "BRL", x: 92, y: 272 },
  ];
  const stables = [
    { code: "USDT", x: 350, y: 146, fill: C.violet, text: C.white },
    { code: "USDC", x: 364, y: 244, fill: C.mint, text: C.ink },
  ];
  return (
    <Frame id={id} label="Monedas locales que se conectan con USDT y USDC, con una factura y su conversión">
      {/* conexiones */}
      {locals.map((l, i) => (
        <path key={l.code} className="onb-flow" style={d(i * 200)} d={`M${l.x + 26},${l.y} C${l.x + 90},${l.y} 150,196 196,196`} stroke={C.lilac} strokeWidth="2" strokeDasharray="5 7" fill="none" />
      ))}
      {stables.map((s, i) => (
        <path key={s.code} className="onb-flow" style={d(300 + i * 200)} d={`M286,196 C320,196 ${s.x - 60},${s.y} ${s.x - 28},${s.y}`} stroke={C.lilac} strokeWidth="2" strokeDasharray="5 7" fill="none" />
      ))}
      {/* factura conectada con la conversión */}
      <g className="onb-rise" style={d(200)}>
        <g filter={`url(#${id}-soft)`}>
          <path d="M206,30 L262,30 L278,46 L278,124 L206,124 Z" fill={C.white} />
        </g>
        <path d="M262,30 L262,46 L278,46" fill={C.soft} />
        <rect x="218" y="48" width="34" height="7" rx="3.5" fill={C.ink} opacity="0.8" />
        <rect x="218" y="64" width="46" height="5" rx="2.5" fill={C.gray} />
        <rect x="218" y="76" width="38" height="5" rx="2.5" fill={C.gray} />
        <rect x="218" y="100" width="28" height="12" rx="6" fill={C.tint} />
        <text x="232" y="109" textAnchor="middle" fontSize="8" fontWeight="700" fill={C.violetInk}>PEN</text>
      </g>
      <path className="onb-draw" style={d(700)} pathLength={1} d="M242,124 L242,160" stroke={C.violet} strokeWidth="2" strokeLinecap="round" fill="none" />
      {/* indicador cambiario: tu regla y la cotización, sin cifras */}
      <Card id={id} x={192} y={160} w={98} h={74}>
        <text x="206" y="178" fontSize="8.5" fontWeight="600" fill={C.violetInk}>Tu regla</text>
        <path d="M206,196 L276,196" stroke={C.violet} strokeWidth="1.4" strokeDasharray="3 3" />
        <path className="onb-draw" style={d(600)} pathLength={1} d="M206,218 L220,212 L232,215 L246,204 L258,200 L276,190" stroke={C.mintInk} strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <circle className="onb-pop onb-pulse" style={d(1300)} cx="276" cy="190" r="3.6" fill={C.mint} />
      </Card>
      {/* monedas */}
      {locals.map((l, i) => (
        <g key={l.code} className="onb-float" style={d(i * 500)}>
          <g filter={`url(#${id}-soft)`}>
            <circle cx={l.x} cy={l.y} r="26" fill={C.white} />
          </g>
          <circle cx={l.x} cy={l.y} r="20" fill="none" stroke={C.line} strokeWidth="1.5" />
          <text x={l.x} y={l.y + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill={C.ink}>{l.code}</text>
        </g>
      ))}
      {stables.map((s, i) => (
        <g key={s.code} className="onb-float" style={d(300 + i * 600)}>
          <g filter={`url(#${id}-soft)`}>
            <circle cx={s.x} cy={s.y} r="28" fill={s.fill} />
          </g>
          <text x={s.x} y={s.y + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill={s.text}>{s.code}</text>
        </g>
      ))}
      <Person x={492} y={332} flip gesture="phone" scale={0.94} />
    </Frame>
  );
}

export function ArtLiquidity() {
  const id = "onb4";
  const pots = [
    { x: 206, label: "Reservas", fill: C.violet, level: 70, protect: true },
    { x: 312, label: "Pagos próximos", fill: C.lilac, level: 56, protect: true },
    { x: 418, label: "Excedente", fill: C.mint, level: 38, protect: false },
  ];
  return (
    <Frame id={id} label="Flujo de dinero dividido entre reservas, pagos próximos y excedente potencial">
      {/* saldo de origen */}
      <g className="onb-rise">
        <g filter={`url(#${id}-soft)`}>
          <rect x="234" y="34" width="148" height="62" rx="16" fill={C.white} />
        </g>
        <rect x="234" y="34" width="10" height="62" rx="5" fill={C.violet} />
        <rect x="258" y="52" width="58" height="7" rx="3.5" fill={C.gray} />
        <rect className="onb-breathe" style={d(400)} x="258" y="68" width="98" height="12" rx="6" fill={C.ink} opacity="0.85" />
      </g>
      {/* flujos */}
      {pots.map((p, i) => (
        <path key={p.label} className="onb-flow" style={d(i * 180)} d={`M308,96 C308,140 ${p.x + 42},150 ${p.x + 42},190`} stroke={p.fill === C.mint ? C.mintInk : C.lilac} strokeWidth="2.2" strokeDasharray="5 7" fill="none" />
      ))}
      {/* recipientes */}
      {pots.map((p, i) => {
        const top = 300 - p.level;
        return (
          <g key={p.label}>
            {p.protect ? null : (
              <rect className="onb-glow" x={p.x - 6} y="184" width="96" height="128" rx="22" fill={C.mint} opacity="0.18" />
            )}
            <g filter={`url(#${id}-shadow)`}>
              <rect x={p.x} y="190" width="84" height="116" rx="18" fill={C.white} />
            </g>
            <clipPath id={`${id}-clip-${i}`}>
              <rect x={p.x + 8} y="198" width="68" height="100" rx="12" />
            </clipPath>
            <rect x={p.x + 8} y="198" width="68" height="100" rx="12" fill={C.tint} />
            <g clipPath={`url(#${id}-clip-${i})`}>
              <rect className="onb-grow-y" style={d(500 + i * 220)} x={p.x + 8} y={top} width="68" height={p.level} fill={p.fill} />
            </g>
            {p.protect ? (
              <g transform={`translate(${p.x + 72} 196)`}>
                <g className="onb-pop" style={d(1200 + i * 160)}>
                  <circle r="13" fill={C.ink} />
                  <g transform="scale(0.85)">{Shield(C.white)}</g>
                </g>
              </g>
            ) : (
              <g transform={`translate(${p.x + 72} 196)`}>
                <g className="onb-pop" style={d(1500)}>
                  <circle r="13" fill={C.mint} />
                  <path d="M0,-6 L1.8,-1.8 L6,0 L1.8,1.8 L0,6 L-1.8,1.8 L-6,0 L-1.8,-1.8 Z" fill={C.ink} />
                </g>
              </g>
            )}
            <text x={p.x + 42} y="326" textAnchor="middle" fontSize="11" fontWeight="600" fill={C.ink}>{p.label}</text>
          </g>
        );
      })}
      <Person x={104} y={332} gesture="present" jacket={C.violet} scale={0.96} />
    </Frame>
  );
}

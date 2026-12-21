export const DASHBOARD_SIZE = {width: 1600, height: 770};

const CURRENT = {
  background: "#eceef2",
  card: "#fff",
  radius: 4,
  text: "#333a45",
  muted: "#8a93a2",
  revenue: "#b8c0cc",
  users: "#8d99ae",
  retention: "#a3adbd",
};

const REDESIGN: typeof CURRENT = {
  background: "linear-gradient(135deg, #4a2015, #231334 75%)",
  card: "rgb(255 255 255 / 0.07)",
  radius: 28,
  text: "#fff",
  muted: "#d9c3bb",
  revenue: "#be9feb",
  users: "#fc7d54",
  retention: "#f6c260",
};

const USERS = [62, 58, 70, 64, 82, 78, 96, 90, 118, 112, 138, 150];
const REVENUE = [40, 46, 42, 52, 50, 60, 58, 70, 66, 80, 84, 92];

function line(values: number[], smooth: boolean) {
  const points = values.map((value, index) => ({
    x: index * 100,
    y: 190 - value * 1.15,
  }));

  return points
    .map(({x, y}, index) => {
      const previous = points[index - 1];
      if (!previous) return `M${x} ${y}`;
      if (!smooth) return `L${x} ${y}`;
      return `C${x - 50} ${previous.y} ${x - 50} ${y} ${x} ${y}`;
    })
    .join(" ");
}

/**
 * The sample screenshot attached to the draft: a plain dashboard or its
 * redesign.
 */
export function dashboard(design: "current" | "redesign") {
  const redesign = design === "redesign";
  const style = redesign ? REDESIGN : CURRENT;
  const users = line(USERS, redesign);

  const metric = (
    name: string,
    value: string,
    change: string,
    color: string,
  ) => `
    <section class="metric" style="--color: ${color}">
      <h2>${name}</h2>
      <strong>${value}</strong><em style="color: ${redesign ? color : style.muted}">${change}</em>
    </section>`;

  return `
    <style>
      * { box-sizing: border-box; margin: 0; }
      body {
        width: ${DASHBOARD_SIZE.width}px;
        height: ${DASHBOARD_SIZE.height}px;
        padding: 56px;
        display: grid;
        grid-template-rows: auto 1fr;
        gap: 36px;
        background: ${style.background};
        color: ${style.text};
        font: 500 30px Inter;
      }
      .metrics {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 36px;
      }
      section {
        position: relative;
        overflow: hidden;
        padding: 34px 40px;
        border-radius: ${style.radius}px;
        background: ${style.card};
      }
      .metric::before {
        content: "";
        position: absolute;
        inset: 0 auto 0 0;
        width: 10px;
        background: var(--color);
      }
      h2 { font: inherit; color: ${style.muted}; }
      strong {
        font-size: 88px;
        font-weight: 750;
        letter-spacing: -3px;
        line-height: 1.15;
      }
      em {
        margin-left: 18px;
        font-size: 36px;
        font-style: normal;
        font-weight: 650;
      }
      svg {
        position: absolute;
        inset: auto 0 0;
        width: 100%;
        height: 82%;
      }
      path { fill: none; stroke-width: 6; vector-effect: non-scaling-stroke; }
    </style>
    <div class="metrics">
      ${metric("Revenue", "$84k", "+18%", style.revenue)}
      ${metric("Active users", "12.4k", "+9%", style.users)}
      ${metric("Retention", "94%", "+3%", style.retention)}
    </div>
    <section>
      <h2>Growth this year</h2>
      <svg viewBox="0 0 1100 190" preserveAspectRatio="none">
        <linearGradient id="fill" x2="0" y2="1">
          <stop stop-color="${style.users}" stop-opacity="0.75" />
          <stop offset="1" stop-color="${style.users}" stop-opacity="0" />
        </linearGradient>
        ${redesign ? `<path d="${users} V190 H0 Z" style="fill: url(#fill)" />` : ""}
        <path d="${users}" stroke="${style.users}" />
        <path d="${line(REVENUE, redesign)}" stroke="${style.revenue}" />
      </svg>
    </section>`;
}

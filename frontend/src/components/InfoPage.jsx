import { Link } from "react-router-dom";
import Footer from "./Footer";
import Navbar from "./Navbar";

const paths = {
  overview: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  inbox: "M3 13h5l2 3h4l2-3h5M3 13l3-9h12l3 9v7H3zM12 3v7m-3-3 3 3 3-3",
  history: "M3 4v6h6M3 10a9 9 0 1 1 1 7M12 7v5l3 2",
  wallet: "M20 8H5a2 2 0 1 1 0-4h13v4M3 6v12a2 2 0 0 0 2 2h15V8M21 12h-5a2 2 0 0 0 0 4h5z",
  star: "m12 2 3.1 6.4 7 1-5 5 1.1 7-6.2-3.3-6.2 3.3 1.1-7-5-5 7-1z",
  bell: "M18 9a6 6 0 0 0-12 0c0 6-3 6-3 8h18c0-2-3-2-3-8M10 21h4",
  user: "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2",
  settings: "M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5.9-1.5 2.4M12 17v.1",
  logout: "M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M15 7l5 5-5 5M9 12h11",
  menu: "M3 5h18M3 12h18M3 19h18",
  close: "m6 6 12 12M6 18 18 6",
  refresh: "M20 4v6h-6M4 20v-6h6m10-4a8.3 8.3 0 0 0-15-3m-1 7a8.3 8.3 0 0 0 15 3",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  diagonal: "M5 19 19 5M6 5h13v13",
  down: "m6 9 6 6 6-6",
  plus: "M5 12h14M12 5v14",
  pin: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  people: "M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M12.5 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM16 3.5a4 4 0 0 1 0 7.5M18 15.4a4 4 0 0 1 4 4V21",
  wrench: "M21 6.5a6 6 0 0 1-7.7 7.6l-7 7a2.4 2.4 0 0 1-3.4-3.4l7-7A6 6 0 0 1 17.5 3L14 6.5 17.5 10 21 6.5Z",
  camera: "M4 6.5h3l2-3h6l2 3h3a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2",
  mail: "M4 4.5h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2ZM2 7l10 7L22 7",
  car: "m4 11 2-5a2 2 0 0 1 2-1.5h8A2 2 0 0 1 18 6l2 5M2 10l2 1h16l2-1M4 11l-1 2v7h4v-2h10v2h4v-7l-1-2M6 14.5h2m8 0h2",
  bike: "M8.5 16.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM22.5 16.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM19 16.5 15 5h-3M3 9l6 1 2-2h5M5 16.5h6l4.5-7M9 10l2 6.5",
  tyre: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM18 12a6 6 0 1 1-12 0 6 6 0 1 1 12 0ZM12 12V6m0 6 5.7-1.9M12 12l3.5 4.9M12 12l-3.5 4.9M12 12l-5.7-1.9",
  battery: "M4 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM6 4h3m6 0h3M5.5 13.5h4m5 0h4m-2-2v4",
};

export function InfoIcon({ name, className = "size-5" }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d={paths[name]} />
    </svg>
  );
}

export function SectionLabel({ children }) {
  return (
    <p className="inline-flex items-center gap-3 text-xs font-extrabold uppercase tracking-[0.16em] text-cyan-700">
      <span aria-hidden="true" className="h-[3px] w-8 rounded-full bg-amber-400" />
      {children}
    </p>
  );
}

export function InfoLink({ to, className, children }) {
  function startAtTop(event) {
    if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }

  return <Link to={to} className={className} onClick={startAtTop}>{children}</Link>;
}

export function ActionLink({ to, children }) {
  return (
    <InfoLink to={to}
      className="inline-flex min-h-12 shrink-0 items-center justify-center gap-3 rounded-xl bg-amber-400 px-5 text-sm font-extrabold text-slate-950 transition-colors hover:bg-amber-500 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-700">
      {children}
      <InfoIcon name="arrow" className="size-[18px]" />
    </InfoLink>
  );
}

export function PageWidth({ children, className = "" }) {
  return (
    <div className={`mx-auto w-full max-w-[1440px] px-5 sm:px-9 lg:px-[8vw] 2xl:px-28 ${className}`}>
      {children}
    </div>
  );
}

export default function InfoPage({ children }) {
  return (
    <div className="min-h-screen bg-white text-[#142139]">
      <Navbar />
      <main>{children}</main>
      <Footer />
    </div>
  );
}

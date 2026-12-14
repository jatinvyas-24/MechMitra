import { useEffect, useRef, useState } from "react";
import { InfoIcon } from "../components/InfoPage";

// Convert [longitude, latitude] to normalized Web Mercator tile coordinates.
function project([lon, lat]) {
  const angle = Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI / 180;
  return [(lon + 180) / 360, (1 - Math.asinh(Math.tan(angle)) / Math.PI) / 2];
}

export default function LiveMap({ destination, mechanic, canNavigate }) {
  const frame = useRef(null);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  const height = 260;
  const [x, y] = project(destination);
  const [mx, my] = mechanic ? project(mechanic) : [x, y];
  const fit = Math.floor(Math.log2(Math.min(
    Math.max(1, width - 80) / (Math.abs(mx - x) || 1e-9),
    (height - 80) / (Math.abs(my - y) || 1e-9),
  ) / 256));
  const level = Math.max(1, Math.min(18, Math.min(16, fit) + zoom));
  const size = 256 * 2 ** level;
  const left = (x + mx) * size / 2 - width / 2;
  const top = (y + my) * size / 2 - height / 2;
  const tiles = [];
  for (let i = Math.floor(left / 256); width && i * 256 < left + width; i++) {
    for (let j = Math.floor(top / 256); j * 256 < top + height; j++) {
      if (j < 0 || j >= 2 ** level) continue;
      const column = (i + 2 ** level) % 2 ** level;
      const url = `https://tile.openstreetmap.org/${level}/${column}/${j}.png`;
      tiles.push(<img key={url} alt="" draggable={false} src={url} onError={() => setFailed(true)}
        className="absolute size-64 max-w-none" style={{ left: i * 256 - left, top: j * 256 - top }} />);
    }
  }
  const target = destination[1] + "," + destination[0];
  const mapsUrl = canNavigate
    ? "https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" + target
    : "https://www.google.com/maps/search/?api=1&query=" + target;
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white" aria-label="Live map">
      <div ref={frame} className="relative isolate overflow-hidden bg-slate-100" style={{ height }}>
        {tiles}
        {width > 0 && (
          <>
            <span title="Repair location" className="absolute -translate-x-1/2 -translate-y-full rounded-full bg-[#103a5a] p-1.5 text-white shadow-md ring-2 ring-white"
              style={{ left: x * size - left, top: y * size - top }}><InfoIcon name="pin" /></span>
            {mechanic && <span title="Mechanic" className="absolute size-4 -translate-1/2 rounded-full bg-cyan-600 ring-4 ring-white"
              style={{ left: mx * size - left, top: my * size - top }} />}
          </>
        )}
        <div className="absolute right-3 top-3 grid overflow-hidden rounded-lg bg-white text-xl font-bold shadow">
          <button type="button" className="size-10" aria-label="Zoom in" disabled={level >= 18} onClick={() => setZoom(zoom + 1)}>+</button>
          <button type="button" className="size-10 border-t border-slate-200" aria-label="Zoom out" disabled={level <= 1} onClick={() => setZoom(zoom - 1)}>−</button>
          <button type="button" className="h-9 border-t border-slate-200 text-xs" onClick={() => setZoom(0)}>Fit</button>
        </div>
        {failed && <p className="absolute bottom-6 left-2 bg-white px-2 py-1 text-xs">Map unavailable. Open Google Maps below.</p>}
        <a className="absolute bottom-0 right-0 bg-white/95 px-1 text-[11px] underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
        <span className="flex flex-wrap items-center gap-2 text-slate-600">
          <span className="size-2.5 rounded-full bg-[#103a5a]" /> Repair location
          {mechanic && <><span className="ml-2 size-2.5 rounded-full bg-cyan-600" />{canNavigate ? "You" : "Mechanic"}</>}
        </span>
        <a href={mapsUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 font-bold text-cyan-800 hover:underline">
          {canNavigate ? "Navigate" : "Open in Google Maps"} <InfoIcon name="diagonal" className="size-4" />
        </a>
      </div>
    </section>
  );
}

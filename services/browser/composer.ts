import { mountCells, type CounterProps } from "./index";

let cells: ReturnType<typeof mountCells> | undefined;
const start = () => { cells?.unmount(); cells = mountCells(); };
const update = (event: Event) => {
  const detail = (event as CustomEvent<{ instanceId: string; props: CounterProps }>).detail;
  if (detail?.instanceId && detail.props) cells?.update(detail.instanceId, detail.props);
};

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
else start();
document.addEventListener("cell:update", update);
document.addEventListener("cell:unmount", (event) => {
  const instanceId = (event as CustomEvent<{ instanceId: string }>).detail?.instanceId;
  if (instanceId) cells?.unmount(instanceId);
});
document.addEventListener("cell:mount", (event) => {
  const instanceId = (event as CustomEvent<{ instanceId: string }>).detail?.instanceId;
  if (instanceId) cells?.mount(instanceId);
});
window.addEventListener("pagehide", () => { cells?.unmount(); cells = undefined; });
window.addEventListener("pageshow", (event) => { if (event.persisted) start(); });

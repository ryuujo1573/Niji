export interface CounterProps {
  initialValue?: number;
  locale?: string;
  actionLabel?: string;
}

export interface CellController {
  update(props: CounterProps): void;
  unmount(): void;
}

export function mountCounter(element: HTMLElement): CellController {
  const button = element.querySelector<HTMLButtonElement>("[data-fc-increment]");
  const output = element.querySelector<HTMLOutputElement>("[data-fc-value]");
  if (!button || !output) throw new Error("Counter requires a button and an output");
  let value = Number(element.dataset.fcInitial ?? 0);
  if (!Number.isFinite(value)) value = 0;
  let locale = element.dataset.locale ?? document.documentElement.lang ?? "en";
  let active = true;
  const labels: Record<string, { count: string; increment: string }> = {
    en: { count: "Current count", increment: "Add one" },
    "zh-CN": { count: "当前计数", increment: "加一" },
    ja: { count: "現在のカウント", increment: "1 を追加" },
  };
  const render = () => {
    let formatter: Intl.NumberFormat;
    try { formatter = new Intl.NumberFormat(locale); }
    catch { formatter = new Intl.NumberFormat("en"); }
    output.textContent = formatter.format(value);
    output.setAttribute("aria-label", (labels[locale] ?? labels.en)!.count);
  };
  const increment = () => { value += 1; render(); };
  button.addEventListener("click", increment);
  element.dataset.fcMounted = "true";
  render();
  return {
    update(props) {
      if (!active) return;
      if (props.initialValue !== undefined && Number.isFinite(props.initialValue)) value = props.initialValue;
      if (props.locale) {
        locale = props.locale;
        if (Object.values(labels).some((label) => label.increment === button.textContent)) {
          button.textContent = (labels[locale] ?? labels.en)!.increment;
        }
      }
      if (props.actionLabel !== undefined) button.textContent = props.actionLabel;
      render();
    },
    unmount() {
      if (!active) return;
      active = false;
      button.removeEventListener("click", increment);
      delete element.dataset.fcMounted;
    },
  };
}

export function mountCells(root: ParentNode = document) {
  const controllers = new Map<HTMLElement, CellController>();
  const suspended = new WeakSet<HTMLElement>();
  const reconcile = () => {
    for (const [element, controller] of controllers) {
      if (!root.contains(element)) {
        controller.unmount();
        controllers.delete(element);
      }
    }
    for (const element of root.querySelectorAll<HTMLElement>('[data-fc-kind="counter"]')) {
      if (!controllers.has(element) && !suspended.has(element)) {
        try { controllers.set(element, mountCounter(element)); }
        catch (error) {
          suspended.add(element);
          element.dispatchEvent(new CustomEvent("cell:error", {
            bubbles: true,
            detail: { instanceId: element.dataset.fcId, message: error instanceof Error ? error.message : "Mount failed" },
          }));
        }
      }
    }
  };
  reconcile();
  const observer = new MutationObserver(reconcile);
  observer.observe(root, { childList: true, subtree: true });
  return {
    mount(instanceId: string) {
      for (const element of root.querySelectorAll<HTMLElement>("[data-fc-id]")) {
        if (element.dataset.fcId === instanceId) suspended.delete(element);
      }
      reconcile();
    },
    update(instanceId: string, props: CounterProps) {
      for (const [element, controller] of controllers) {
        if (element.dataset.fcId === instanceId) controller.update(props);
      }
    },
    unmount(instanceId?: string) {
      if (instanceId === undefined) observer.disconnect();
      for (const [element, controller] of controllers) {
        if (instanceId === undefined || element.dataset.fcId === instanceId) {
          controller.unmount();
          suspended.add(element);
          controllers.delete(element);
        }
      }
    },
  };
}

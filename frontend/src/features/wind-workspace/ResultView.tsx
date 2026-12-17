export { BaseResultView, DataTable } from "./BaseResultView";
import { InteractiveResultView } from "./InteractiveResultView";
import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { copyFigure, reportSnapshot } from "./reportSnapshot";
import { rememberPreview } from "./chartReports";
import { download, rasterize } from "./reportDownload";
import "./galleryActions.css";

export function ResultView(
  props: ComponentProps<typeof InteractiveResultView>,
) {
  const ref = useRef<HTMLDivElement>(null);
  const { run, outputId, output } = props;
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || props.exportMode) return;
    let changed = false;
    const mark = (e: Event) => {
      if (
        e.target instanceof Element &&
        !e.target.closest("details,.ww-save-figure,a") &&
        e.target.closest('select,input,button,[role="slider"],[tabindex]')
      )
        changed = true;
    };
    const drag = (e: PointerEvent) => {
      if (e.buttons && e.target instanceof Element && e.target.closest("svg"))
        changed = true;
    };
    const buttons = new Map<SVGSVGElement, HTMLButtonElement>();
    function update() {
      if (!root) return;
      for (const [svg, button] of buttons)
        if (!root.contains(svg)) {
          button.remove();
          buttons.delete(svg);
        }
      const bounds = root.getBoundingClientRect();
      for (const svg of root.querySelectorAll("svg")) {
        if (
          svg.closest("details,button,svg svg") ||
          !svg.hasAttribute("viewBox")
        )
          continue;
        const rect = svg.getBoundingClientRect();
        if (rect.width < 100) continue;
        let button = buttons.get(svg);
        if (!button) {
          button = document.createElement("button");
          button.type = "button";
          button.className = "ww-save-figure";
          const action = button;
          action.textContent = "下载 PNG";
          action.setAttribute(
            "aria-label",
            "下载 " +
              (svg.getAttribute("aria-label") || output.title) +
              " PNG 图片",
          );
          action.onclick = async () => {
            action.disabled = true;
            action.textContent = "生成中…";
            try {
              const figure = copyFigure(svg, output.title);
              const name =
                figure.querySelector("figcaption")?.textContent || output.title;
              const png = await rasterize(figure.querySelector("svg")!, 2400);
              download(png, name + ".png");
              action.textContent = "下载 PNG";
            } catch {
              action.textContent = "下载失败，重试";
            } finally {
              action.disabled = false;
            }
          };
          buttons.set(svg, button);
          root.append(button);
        }
        button.style.top = rect.top - bounds.top + 4 + "px";
        button.style.left = rect.right - bounds.left - 92 + "px";
      }
    }
    const hover = (e: PointerEvent) => {
      const active =
        e.target instanceof Element ? e.target.closest("svg") : null;
      for (const [svg, btn] of buttons)
        btn.classList.toggle("is-visible", svg === active || btn === e.target);
    };
    const resize = new ResizeObserver(update);
    resize.observe(root);
    const observer = new MutationObserver(update);
    observer.observe(root, { childList: true, subtree: true });
    root.addEventListener("pointerover", hover);
    root.addEventListener("pointermove", drag);
    root.addEventListener("change", mark, true);
    root.addEventListener("click", mark, true);
    update();
    return () => {
      observer.disconnect();
      resize.disconnect();
      root.removeEventListener("pointerover", hover);
      root.removeEventListener("pointermove", drag);
      root.removeEventListener("change", mark, true);
      root.removeEventListener("click", mark, true);
      buttons.forEach((b) => b.remove());
      const active = root.querySelector<HTMLElement>("[data-active-run]");
      if (
        changed &&
        active &&
        active.ariaBusy !== "true" &&
        output.status === "ready" &&
        root.querySelector("svg")
      ) {
        const html = reportSnapshot(root, output.title);
        if (html.includes("<svg"))
          rememberPreview(run, outputId, {
            run_id: active.dataset.activeRun || run.id,
            output_id: outputId,
            title: output.title,
            html,
          });
      }
    };
  }, [run, outputId, output.title, output.status, props.exportMode]);
  return (
    <div ref={ref} className="ww-gallery-chart">
      <InteractiveResultView {...props} />
    </div>
  );
}

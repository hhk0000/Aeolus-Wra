import { useChartColors } from "../../app/chartReading";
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
  const colors = useChartColors();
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
    const actions = new Map<SVGSVGElement, HTMLElement>();
    function update() {
      if (!root) return;
      for (const [svg, bar] of actions) {
        if (!root.contains(svg)) {
          bar.remove();
          actions.delete(svg);
        }
      }
      for (const svg of root.querySelectorAll<SVGSVGElement>("svg[viewBox]")) {
        if (
          actions.has(svg) ||
          svg.closest(
            "details,button,svg svg,.ww-rose-item,.ww-no-auto-actions",
          ) ||
          svg.getBoundingClientRect().width < 100
        )
          continue;
        const bar = document.createElement("div");
        bar.className = "ww-figure-actions";
        const title = svg.getAttribute("aria-label") || output.title;
        const caption = document.createElement("strong");
        caption.textContent = title;
        bar.append(caption);
        for (const copy of [false, true]) {
          const action = document.createElement("button");
          action.type = "button";
          action.className = "ww-save-figure";
          const label = copy ? "复制" : "下载 PNG";
          action.textContent = label;
          action.setAttribute(
            "aria-label",
            copy ? "复制" + title : "下载 " + title + " PNG 图片",
          );
          action.onclick = async () => {
            action.disabled = true;
            action.textContent = "生成中…";
            try {
              const figure = copyFigure(svg, output.title);
              const name =
                figure.querySelector("figcaption")?.textContent || output.title;
              const png = await rasterize(figure.querySelector("svg")!, 2400);
              if (copy)
                await navigator.clipboard.write([
                  new ClipboardItem({ "image/png": png }),
                ]);
              else download(png, name + ".png");
              action.textContent = "✓ 已完成";
              window.setTimeout(() => {
                action.textContent = label;
                action.disabled = false;
              }, 1500);
            } catch {
              action.textContent = copy ? "复制失败，重试" : "下载失败，重试";
              action.disabled = false;
            }
          };
          bar.append(action);
        }
        actions.set(svg, bar);
        const figure = svg.closest("figure");
        if (figure) figure.prepend(bar);
        else svg.before(bar);
      }
    }
    const resize = new ResizeObserver(update);
    resize.observe(root);
    const observer = new MutationObserver(update);
    observer.observe(root, { childList: true, subtree: true });

    root.addEventListener("pointermove", drag);
    root.addEventListener("change", mark, true);
    root.addEventListener("click", mark, true);
    update();
    return () => {
      observer.disconnect();
      resize.disconnect();

      root.removeEventListener("pointermove", drag);
      root.removeEventListener("change", mark, true);
      root.removeEventListener("click", mark, true);
      actions.forEach((b) => b.remove());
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
          rememberPreview(
            run,
            outputId,
            {
              run_id: active.dataset.activeRun || run.id,
              output_id: outputId,
              title: output.title,
              html,
            },
            colors,
          );
      }
    };
  }, [run, outputId, output.title, output.status, props.exportMode, colors]);
  return (
    <div ref={ref} className="ww-gallery-chart">
      <InteractiveResultView {...props} />
    </div>
  );
}

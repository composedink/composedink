import { useEffect, useRef, useState, type KeyboardEvent } from "react";

export function useQuietChrome(zen: boolean, close: () => void) {
  const main = useRef<HTMLElement>(null);
  const [awake, setAwake] = useState(false);
  const [typing, setTyping] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (zen) {
      setAwake(false);
      setTyping(true);
    }
  }, [zen]);
  useEffect(() => {
    const root = main.current;
    if (!root) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() =>
        setError(
          [...root.querySelectorAll('[role="alert"]')].some(
            (el) => el.getClientRects().length > 0 && !el.hasAttribute("hidden"),
          ),
        ),
      );
    };
    const observer = new MutationObserver(measure);
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["hidden", "class"],
    });
    measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  useEffect(() => {
    const wake = () => {
      if (!zen) {
        setAwake(true);
        setTyping(false);
      }
    };
    window.addEventListener("pointermove", wake);
    return () => window.removeEventListener("pointermove", wake);
  }, [zen]);
  return {
    main,
    typing,
    awake: awake || error,
    revealSelection: () => setTyping(false),
    onFocusCapture(this: void, event: React.FocusEvent) {
      if (event.target instanceof Element && event.target.closest(".quiet-chrome")) setAwake(true);
    },
    onBeforeInputCapture(this: void, event: React.FormEvent) {
      if (event.target instanceof Element && event.target.closest(".cm-content, .post-title")) {
        setAwake(false);
        setTyping(true);
        close();
      }
    },
    onKeyDownCapture(this: void, event: KeyboardEvent) {
      if (event.key === "F6") {
        event.preventDefault();
        main.current
          ?.querySelector<HTMLElement>(
            ".writing-line a:not([hidden]), .writing-line button, .writing-line input",
          )
          ?.focus();
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (
        event.key === "Escape" &&
        target.closest(".quiet-chrome") &&
        !target.closest('[role="dialog"]')
      ) {
        event.preventDefault();
        close();
        requestAnimationFrame(() =>
          main.current
            ?.querySelector<HTMLElement>(".writing-line a:not([hidden]), .writing-line button")
            ?.focus(),
        );
      }
      if (!target.closest(".cm-content, .post-title")) return;
      if (event.key === "Escape") close();
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        (event.key.length === 1 || ["Enter", "Backspace", "Delete"].includes(event.key))
      ) {
        setAwake(false);
        setTyping(true);
        close();
      } else if (/^(Arrow|Home|End|Page|Tab|Escape)/.test(event.key)) setTyping(false);
    },
  };
}

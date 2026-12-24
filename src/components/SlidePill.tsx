import { useLayoutEffect, useRef } from 'react';

/**
 * 會滑動的選取底色：放在分頁列裡第一個位置，自動滑到目前選中的按鈕底下。
 * 分頁列要是 relative，按鈕也要是 relative（才會蓋在底色上面）。
 */
export default function SlidePill({ active, on, className = '' }: {
  /** 找出「目前選中按鈕」的選擇器 */
  active: string;
  /** 目前選中的值，變了就滑過去 */
  on: string | number | boolean;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const pill = ref.current;
    const box = pill?.parentElement;
    if (!pill || !box) return;
    const place = (slide: boolean) => {
      const btn = box.querySelector<HTMLElement>(active);
      if (!btn || !btn.offsetWidth) { pill.style.opacity = '0'; delete pill.dataset.ready; return; }
      if (!slide) pill.style.transition = 'none';
      pill.style.width = `${btn.offsetWidth}px`;
      pill.style.height = `${btn.offsetHeight}px`;
      pill.style.transform = `translate(${btn.offsetLeft}px, ${btn.offsetTop}px)`;
      pill.style.opacity = '1';
      pill.dataset.ready = '1';
      if (!slide) { void pill.offsetWidth; pill.style.transition = ''; }
    };
    // 剛出現（或原本整列藏著）就直接就位，之後才用滑的
    place(pill.dataset.ready === '1');
    if (typeof ResizeObserver !== 'function') return;
    // 轉向、字型載入後尺寸會變，直接對齊不滑動；第一次回報是剛開始觀察，略過才不會打斷滑動
    let first = true;
    const ro = new ResizeObserver(() => { if (first) { first = false; return; } place(false); });
    ro.observe(box);
    return () => ro.disconnect();
  }, [active, on]);
  return <span ref={ref} aria-hidden="true" className={`slide-pill ${className}`} />;
}
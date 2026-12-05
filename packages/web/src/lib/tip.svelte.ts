export const tip = $state({ text: '', x: 0, y: 0, on: false });

export const showTip = (text: string, target: Element, ev?: MouseEvent): void => {
  const r = target.getBoundingClientRect();
  tip.text = text;
  tip.x = ev ? ev.clientX + 12 : r.left + r.width / 2;
  tip.y = ev ? ev.clientY + 12 : Math.max(8, r.top - 36);
  tip.on = true;
};
export const hideTip = (): void => {
  tip.on = false;
};

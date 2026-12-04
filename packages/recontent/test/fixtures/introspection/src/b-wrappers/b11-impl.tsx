import { Component, type ReactNode, type Ref } from "react";

/**
 * Primary themed action button.
 *
 * @usage Prefer a link when navigating.
 * @category Actions
 */
export function B11Impl({
  label,
  size = "md",
}: {
  label: string;
  size?: "sm" | "md";
  theme?: string;
}) {
  return <button data-size={size}>{label}</button>;
}

/**
 * Impl description that should not leak when the wrapper is documented.
 *
 * @usage Impl usage that should not be mixed with the wrapper.
 * @category ImplCategory
 */
export function B12Impl(props: { open?: boolean }, ref: Ref<HTMLDivElement>) {
  return <div ref={ref}>{String(props.open)}</div>;
}

export function B13RootImpl({
  value,
  children,
}: {
  value: string;
  children?: ReactNode;
  theme?: string;
}) {
  return <div data-value={value}>{children}</div>;
}

/**
 * Item inside a B13 list.
 *
 * @usage Render inside B13.
 */
export function B13ItemImpl({ id, active = false }: { id: string; active?: boolean }) {
  return <li data-active={active}>{id}</li>;
}

export function B13Plain(props: { label: string }) {
  return <span>{props.label}</span>;
}

export class B15Impl extends Component<{ label: string; size?: "sm" | "lg"; theme?: string }> {
  static defaultProps = { size: "lg" };

  render() {
    return <button data-size={this.props.size}>{this.props.label}</button>;
  }
}

export function trackClick({ event = "click" }: { event?: string }): void {
  void event;
}

export const loadHeavy = () => import("../b-wrappers/heavy");

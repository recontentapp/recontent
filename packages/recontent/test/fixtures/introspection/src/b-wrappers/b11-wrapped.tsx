import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { forwardRef, lazy, memo, type ComponentType } from "react";

import { A1 } from "../a-declarations/a1-a2";
import {
  B11Impl,
  B12Impl,
  B13ItemImpl,
  B13Plain,
  B13RootImpl,
  B15Impl,
  loadHeavy,
  trackClick,
} from "./b11-impl";

function withTheme<P extends { theme?: string }>(
  component: ComponentType<P>,
): ComponentType<Omit<P, "theme">> {
  return component as never;
}

function withAnalytics<P>(
  _track: (arg: { event?: string }) => void,
  component: ComponentType<P>,
): ComponentType<P> {
  return component;
}

export const B11 = withTheme(B11Impl);

/** Wrapper-only description. */
export const B12 = memo(forwardRef(B12Impl));

export const B13 = Object.assign(withTheme(B13RootImpl), {
  Item: memo(B13ItemImpl),
  Plain: B13Plain,
});

export const B14 = memo(BaseDialog.Popup);

export const B15 = withTheme(B15Impl);

export const B16 = withAnalytics(trackClick, B11Impl);

export const B17 = lazy(loadHeavy);

export const B18 = memo(A1);

/**
 * The BOMA Infos wordmark; the SVG artwork lives outside the JS bundle.
 *
 * `width` and `height` are the frame of the vector master
 * (`assets/brand/boma-infos.svg`); `scripts/make-brand.ts` refuses to export
 * if they drift from `assets/brand/dimensions.json`.
 */
export const BRAND_LOGO = {
  width: 1320,
  height: 360,
  sprite: "/brand/boma-infos.v2.svg",
  light: "/brand/boma-infos-light.v2.svg",
  dark: "/brand/boma-infos-dark.v2.svg",
  social: "/brand/boma-infos-light.v2.png",
  socialWidth: 1120,
  socialHeight: 305,
} as const;

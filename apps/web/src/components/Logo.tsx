import { LOGO_INNER, LOGO_VIEWBOX } from "@surveypad/engine";

/** Crown FM's logo, drawn from the demo's own outlines. Its blue turns white on the dark theme. */
export default function Logo({ height }: { height: number }) {
  return (
    <svg
      className="crownlogo" viewBox={`0 0 ${LOGO_VIEWBOX.width} ${LOGO_VIEWBOX.height}`} style={{ height, width: "auto" }}
      role="img" aria-label="Crown FM" dangerouslySetInnerHTML={{ __html: LOGO_INNER }}
    />
  );
}

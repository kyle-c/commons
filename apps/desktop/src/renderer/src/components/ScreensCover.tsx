import { isPortraitScreen } from "@commons/shared";
import type { ProjectCardData } from "../lib/projectLibrary";

/** One clear lead, with the other captures tucked behind it. Reserve width
 * for a portrait sibling without squeezing the landscape capture. */
export default function ScreensCover({ screens }: { screens: ProjectCardData["coverScreens"] }) {
  const phone = isPortraitScreen(screens[0]);
  return (
    <div className={`screens-cover ${phone ? "phones" : "windows"}`} data-count={screens.length}>
      {screens.map((screen) => (
        <div
          key={screen.frameId}
          className={`cover-screen ${isPortraitScreen(screen) ? "portrait" : "landscape"}`}
          style={{ aspectRatio: `${screen.width} / ${screen.height}` }}
        >
          {screen.url ? (
            <img src={screen.url} alt="" loading="lazy" decoding="async" draggable={false} />
          ) : (
            <span className="cover-blank" />
          )}
          {screen.pin && (
            <span
              className="cover-pin"
              style={{ left: `${screen.pin.fx * 100}%`, top: `${screen.pin.fy * 100}%` }}
            />
          )}
        </div>
      ))}
    </div>
  );
}

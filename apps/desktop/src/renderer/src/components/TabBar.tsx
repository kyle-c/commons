import { useEffect, useRef } from "react";
import { COMMONS_FAVICON_HREF } from "@commons/shared";
import Icon from "./icons";
import type { ProjectTab } from "../lib/tabs";

export default function TabBar({
  tabs,
  active,
  onSelect,
  onClose,
}: {
  tabs: ProjectTab[];
  active: string;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
}) {
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    strip.current?.querySelector(".active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, tabs.length]);

  return (
    <nav className="tab-strip" aria-label="Open projects" ref={strip}>
      <button
        className={`tab tab-home ${active === "home" ? "active" : ""}`}
        aria-current={active === "home" ? "page" : undefined}
        aria-label="Home"
        title="Home"
        onClick={() => onSelect("home")}
      >
        <img src={COMMONS_FAVICON_HREF} width="24" height="24" alt="" />
        <span>Commons</span>
      </button>
      {tabs.map((tab) => (
        <div
          key={tab.id}
          className={`tab ${active === tab.id ? "active" : ""}`}
          onAuxClick={(e) => {
            if (e.button === 1) onClose(tab.id);
          }}
        >
          <button
            className="tab-name"
            title={tab.name}
            aria-current={active === tab.id ? "page" : undefined}
            onClick={() => onSelect(tab.id)}
          >
            {tab.name}
          </button>
          <button
            className="tab-x"
            aria-label={`Close ${tab.name}`}
            title="Close tab"
            onClick={() => onClose(tab.id)}
          >
            <Icon name="close" size={13} />
          </button>
        </div>
      ))}
    </nav>
  );
}

import React, { useEffect, useMemo, useState } from "react";
import {
  PILOT_CORRIDORS,
  TIMELINE_TICKS,
  nearestTickIndex,
  type CorridorPreset,
} from "../utils/temporal";
import type { CorridorKey, LineageEvent } from "../types/registry";

interface TimelineDockProps {
  useTimeline: boolean;
  activeYear: number;
  activeCorridor: CorridorKey;
  lineageEvents: LineageEvent[];
  onSetTimeline: (enabled: boolean, year?: number) => void;
  onSelectCorridor: (corridor: CorridorPreset) => void;
  onSelectEstateByPcode: (pcode: string) => void;
}

const MAJOR_TICKS = [1627, 1700, 1760, 1800, 1840, 1900, 1970, 2026];

export const TimelineDock: React.FC<TimelineDockProps> = ({
  useTimeline,
  activeYear,
  activeCorridor,
  lineageEvents,
  onSetTimeline,
  onSelectCorridor,
  onSelectEstateByPcode,
}) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [fastSpeed, setFastSpeed] = useState(false);

  const tickIdx = useMemo(() => nearestTickIndex(activeYear), [activeYear]);

  // Step forward in 10-year increments when playing
  useEffect(() => {
    if (!isPlaying) return;
    if (!useTimeline) {
      onSetTimeline(true, TIMELINE_TICKS[0]);
    }
    const ms = fastSpeed ? 650 : 1250;
    const timer = window.setInterval(() => {
      const nextIdx = nearestTickIndex(activeYear) + 1;
      if (nextIdx >= TIMELINE_TICKS.length) {
        setIsPlaying(false);
        return;
      }
      onSetTimeline(true, TIMELINE_TICKS[nextIdx]);
    }, ms);
    return () => window.clearInterval(timer);
  }, [isPlaying, fastSpeed, useTimeline, activeYear, onSetTimeline]);

  // Stop playing if timeline is switched back to All Years
  useEffect(() => {
    if (!useTimeline && isPlaying) {
      setIsPlaying(false);
    }
  }, [useTimeline, isPlaying]);

  const handleTogglePlay = () => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (!useTimeline || tickIdx >= TIMELINE_TICKS.length - 1) {
      onSetTimeline(true, TIMELINE_TICKS[0]);
    }
    setIsPlaying(true);
  };

  const handleStep = (delta: -1 | 1) => {
    setIsPlaying(false);
    if (!useTimeline) {
      onSetTimeline(true, delta > 0 ? TIMELINE_TICKS[0] : TIMELINE_TICKS[TIMELINE_TICKS.length - 1]);
      return;
    }
    const next = Math.max(0, Math.min(TIMELINE_TICKS.length - 1, tickIdx + delta));
    onSetTimeline(true, TIMELINE_TICKS[next]);
  };

  // Events occurring in the current 10-year window [activeYear - 9 .. activeYear]
  const decadeEvents = useMemo(() => {
    if (!useTimeline) return [];
    const prevTick = tickIdx > 0 ? TIMELINE_TICKS[tickIdx - 1] : 1600;
    return lineageEvents
      .filter((ev) => {
        const inWindow =
          tickIdx === 0
            ? ev.event_year <= activeYear
            : ev.event_year > prevTick && ev.event_year <= activeYear;
        if (!inWindow) return false;
        if (activeCorridor !== "all" && ev.corridor !== activeCorridor) return false;
        return true;
      })
      .slice(0, 3);
  }, [useTimeline, tickIdx, activeYear, lineageEvents, activeCorridor]);

  return (
    <section className="timeline-dock" id="timeline-dock" aria-label="10-year historical timeline">
      <div className="timeline-top-row">
        <div className="timeline-transport">
          <button
            type="button"
            id="timeline-play"
            className={`timeline-play-btn ${isPlaying ? "playing" : ""}`}
            onClick={handleTogglePlay}
            title={isPlaying ? "Pause 10-year playback" : "Play from 1627 to Present in 10-year steps"}
          >
            {isPlaying ? "❚❚ Pause" : "▶ Play"}
          </button>
          <button
            type="button"
            id="timeline-prev"
            className="timeline-step-btn"
            onClick={() => handleStep(-1)}
            disabled={useTimeline && tickIdx === 0}
            title="Step back 10 years"
          >
            −10y
          </button>
          <button
            type="button"
            id="timeline-next"
            className="timeline-step-btn"
            onClick={() => handleStep(1)}
            disabled={useTimeline && tickIdx === TIMELINE_TICKS.length - 1}
            title="Step forward 10 years"
          >
            +10y
          </button>
          <button
            type="button"
            id="timeline-speed"
            className={`timeline-step-btn ${fastSpeed ? "active" : ""}`}
            onClick={() => setFastSpeed((s) => !s)}
            title="Toggle playback speed"
          >
            {fastSpeed ? "2×" : "1×"}
          </button>
          <button
            type="button"
            id="timeline-mode-toggle"
            className={`timeline-step-btn ${!useTimeline ? "active" : ""}`}
            onClick={() => {
              setIsPlaying(false);
              onSetTimeline(!useTimeline, activeYear);
            }}
            title="Toggle between All Years overview and 10-year Timeline mode"
          >
            {useTimeline ? "All Years" : "1627→Now"}
          </button>
        </div>

        <div className="timeline-year-badge" id="timeline-active-year">
          {useTimeline ? (activeYear === 2026 ? "2026 (Present)" : String(activeYear)) : "All (1627–2026)"}
        </div>

        <div className="corridor-strip" role="group" aria-label="Pilot corridor focus">
          {PILOT_CORRIDORS.map((c) => (
            <button
              key={c.key}
              type="button"
              id={`corridor-${c.key}`}
              className={`corridor-pill ${activeCorridor === c.key ? "active" : ""}`}
              onClick={() => {
                setIsPlaying(false);
                onSelectCorridor(c);
              }}
              title={`Focus on ${c.label}`}
            >
              {c.shortLabel}
            </button>
          ))}
        </div>

        <select
          id="mobile-corridor-select"
          className="corridor-select"
          aria-label="Focus pilot corridor"
          value={activeCorridor}
          onChange={(e) => {
            setIsPlaying(false);
            const found = PILOT_CORRIDORS.find((c) => c.key === e.target.value);
            if (found) onSelectCorridor(found);
          }}
        >
          {PILOT_CORRIDORS.map((c) => (
            <option key={c.key} value={c.key}>
              {c.shortLabel}
            </option>
          ))}
        </select>
      </div>

      <div className="timeline-rail-row">
        <input
          id="timeline-slider"
          type="range"
          min={0}
          max={TIMELINE_TICKS.length - 1}
          step={1}
          value={tickIdx}
          onChange={(e) => {
            setIsPlaying(false);
            const idx = Number(e.target.value);
            onSetTimeline(true, TIMELINE_TICKS[idx]);
          }}
          aria-label="Timeline year slider in 10-year increments (1627 to 2026)"
        />
        <div className="timeline-ticks">
          {MAJOR_TICKS.map((yr) => (
            <button
              key={yr}
              type="button"
              id={`tick-${yr}`}
              className={`tick-btn ${useTimeline && activeYear === yr ? "active" : ""}`}
              onClick={() => {
                setIsPlaying(false);
                onSetTimeline(true, yr);
              }}
            >
              {yr}
            </button>
          ))}
        </div>
      </div>

      {decadeEvents.length > 0 && (
        <div className="timeline-event-ticker" id="timeline-event-ticker">
          <span className="ticker-kicker">This Decade:</span>
          {decadeEvents.map((ev) => {
            const targetEstate = ev.target_pcodes.find((pc) => !pc.startsWith("GY-WARD-")) ??
              ev.source_pcodes.find((pc) => !pc.startsWith("GY-WARD-"));
            return (
              <button
                key={ev.event_id}
                type="button"
                className={`ticker-chip ${ev.state_after}`}
                onClick={() => {
                  if (targetEstate) onSelectEstateByPcode(targetEstate);
                }}
                title={ev.note}
              >
                <strong>{ev.event_year}</strong> · {ev.label_after}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};

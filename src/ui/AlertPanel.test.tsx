import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AlertEvent } from "../core/alerts";
import { AlertPanel } from "./AlertPanel";

const ev = (t: number, key: string, type: AlertEvent["type"] = "raised"): AlertEvent => ({
  t,
  type,
  key,
  message: `${key} message`,
});

describe("AlertPanel live region", () => {
  it("announces only events it has not announced before", () => {
    const a = ev(1, "cpa:1-2");
    const { rerender } = render(<AlertPanel alerts={[]} log={[a]} onSelect={() => {}} />);
    const live = screen.getByTestId("announcer");
    expect(live).toHaveTextContent("New alert: cpa:1-2 message");

    // A new log array that still contains the old event plus one new one.
    const b = ev(2, "zone:r1:3");
    rerender(<AlertPanel alerts={[]} log={[b, a]} onSelect={() => {}} />);
    expect(live).toHaveTextContent("New alert: zone:r1:3 message");
    expect(live).not.toHaveTextContent(/2 new alerts/);
  });

  it("does not announce cleared, zone-enter/exit or lost-track events", () => {
    render(
      <AlertPanel
        alerts={[]}
        log={[ev(1, "cpa:1-2", "cleared"), ev(1, "w1:3", "zone-enter"), ev(1, "lost:4")]}
        onSelect={() => {}}
      />,
    );
    expect(screen.getByTestId("announcer")).toHaveTextContent("");
  });
});

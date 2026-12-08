import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { inlineSource } from "../feed/source";
import { App } from "./App";

function setup() {
  const source = inlineSource(7);
  render(<App source={source} />);
  return { source, user: userEvent.setup() };
}

const rowNames = () =>
  within(screen.getByRole("table"))
    .getAllByRole("rowheader")
    .map((h) => h.textContent);

describe("App", () => {
  it("renders tracks from the feed and labels the feed as synthetic", () => {
    const { source } = setup();
    expect(screen.getByText("Synthetic feed")).toBeInTheDocument();
    act(() => source.advance(30));
    expect(screen.getByRole("table", { name: /tracks \(\d+\)/i })).toBeInTheDocument();
    expect(rowNames().length).toBeGreaterThanOrEqual(18);
    expect(screen.getByRole("img", { name: /track picture: \d+ tracks/i })).toBeInTheDocument();
  });

  it("sorts by risk first, so the alerting vessels are on top", () => {
    const { source } = setup();
    act(() => source.advance(120)); // crossing pair is inside the 12-min window
    const first = within(screen.getByRole("table")).getAllByRole("row")[1]!;
    expect(first).toHaveTextContent(/warning|danger/);
  });

  it("sorts by name when the Vessel header is clicked, then reverses", async () => {
    const { source, user } = setup();
    act(() => source.advance(30));
    const th = screen.getByRole("columnheader", { name: /vessel/i });
    await user.click(within(th).getByRole("button"));
    expect(th).toHaveAttribute("aria-sort", "ascending");
    const asc = rowNames();
    expect(asc).toEqual([...asc].sort((a, b) => a!.localeCompare(b!)));
    await user.click(within(th).getByRole("button"));
    expect(th).toHaveAttribute("aria-sort", "descending");
    expect(rowNames()[0]).toBe(asc.at(-1));
  });

  it("selects a vessel from the table with the keyboard and shows its details", async () => {
    const { source, user } = setup();
    act(() => source.advance(30));
    const btn = screen.getByRole("button", { name: "CORAL MERIDIAN" });
    btn.focus();
    await user.keyboard("{Enter}");
    expect(btn).toHaveAttribute("aria-pressed", "true");
    const detail = screen.getByTestId("detail");
    expect(detail).toHaveTextContent("366100001");
    expect(detail).toHaveTextContent(/kn/);
  });

  it("announces a newly raised CPA alert once, not on every snapshot", () => {
    const { source } = setup();
    act(() => source.advance(10));
    const announcer = screen.getByTestId("announcer");
    act(() => source.advance(120));
    expect(announcer).toHaveTextContent(/new alert.*CPA/i);
    const first = announcer.textContent;
    act(() => source.advance(1));
    expect(announcer.textContent).toBe(first);
  });

  it("clicking an alert selects its vessel", async () => {
    const { source, user } = setup();
    act(() => source.advance(120));
    const list = screen.getByRole("list", { name: "Active alerts" });
    await user.click(within(list).getAllByRole("button")[0]!);
    expect(screen.getByTestId("detail")).toBeInTheDocument();
  });

  it("forwards pause and speed to the source", async () => {
    const { source, user } = setup();
    await user.click(screen.getByRole("radio", { name: "16×" }));
    expect(source.speed).toBe(16);
    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(source.paused).toBe(true);
    expect(screen.getByRole("button", { name: "Resume" })).toHaveAttribute("aria-pressed", "true");
  });
});

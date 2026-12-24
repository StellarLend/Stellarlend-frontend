// @vitest-environment jsdom
import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PageShell } from "./page-shell";

describe("PageShell", () => {
  it("renders children directly as a pass-through wrapper", () => {
    render(
      <PageShell locale="en">
        <div data-testid="child">{"content"}</div>
      </PageShell>
    );

    expect(screen.getByTestId("child")).toHaveTextContent("content");
  });

  it("renders children for es locale without altering them", () => {
    render(
      <PageShell locale="es">
        <div data-testid="child-es">{"contenido"}</div>
      </PageShell>
    );

    expect(screen.getByTestId("child-es")).toHaveTextContent("contenido");
  });
});

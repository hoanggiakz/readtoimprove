import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { LogoMark, Wordmark } from "@/components/common/logo";

describe("LogoMark", () => {
  it("is hidden from screen readers next to the written name", () => {
    const { container } = render(<LogoMark className="h-9 w-9" />);
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("is announced as an image when it stands alone", () => {
    render(<LogoMark title="ReadToImprove" size={52} />);
    const logo = screen.getByRole("img", { name: "ReadToImprove" });
    expect(logo).toHaveAttribute("width", "52");
  });

  it("reads as one word", () => {
    render(<Wordmark />);
    expect(screen.getByText((_, el) => el?.textContent === "ReadToImprove" && el.tagName === "SPAN")).toBeInTheDocument();
  });
});

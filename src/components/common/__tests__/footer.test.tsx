import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Footer } from "@/components/common/footer";

describe("Footer", () => {
  it("says the site is non-profit", () => {
    render(<Footer />);
    expect(screen.getByText(/Dự án phi lợi nhuận, miễn phí cho người học tiếng Anh/)).toBeInTheDocument();
  });

  it("links to the owner's Facebook and Instagram in a new tab", () => {
    render(<Footer />);

    for (const [name, href] of [
      ["Facebook", "https://www.facebook.com/hoanggiakz"],
      ["Instagram", "https://www.instagram.com/_h.giaa/"],
    ]) {
      const link = screen.getByRole("link", { name });
      expect(link).toHaveAttribute("href", href);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
  });

  it("gives an email address for copyright and accuracy reports, with a subject", () => {
    render(<Footer />);

    const links = screen.getAllByRole("link", { name: "hoanggiakz@gmail.com" });
    const hrefs = links.map((l) => l.getAttribute("href"));
    expect(hrefs).toContain(
      `mailto:hoanggiakz@gmail.com?subject=${encodeURIComponent("[ReadToImprove] Bản quyền / Tính xác thực")}`
    );
    expect(hrefs).toContain(`mailto:hoanggiakz@gmail.com?subject=${encodeURIComponent("[ReadToImprove] Liên hệ")}`);
    expect(screen.getByText(/muốn gỡ bài, hoặc phát hiện thông tin, bản dịch chưa chính xác/)).toBeInTheDocument();
  });

  it("links categories to their real pages", () => {
    render(<Footer />);
    expect(screen.getByRole("link", { name: "Tài chính cá nhân" })).toHaveAttribute("href", "/categories/personal-finance");
    expect(screen.getByRole("link", { name: /Tất cả chuyên mục/ })).toHaveAttribute("href", "/categories");
  });
});

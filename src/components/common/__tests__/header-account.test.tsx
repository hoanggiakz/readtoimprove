import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

const { mockSession } = vi.hoisted(() => ({ mockSession: vi.fn() }));
vi.mock("@/components/session/session-provider", () => ({ useClientSession: mockSession }));
vi.mock("@/components/common/user-dropdown-menu", () => ({
  UserDropdownMenu: ({ user, adminHref }: { user: { name: string }; adminHref?: string }) => (
    <div data-testid="menu">
      {user.name}
      {adminHref ? ` admin:${adminHref}` : ""}
    </div>
  ),
}));

import { HeaderAccount, HeaderWordBankLink } from "@/components/common/header-account";

describe("HeaderAccount", () => {
  beforeEach(() => vi.clearAllMocks());

  it("holds the space and shows no buttons while the session loads", () => {
    mockSession.mockReturnValue({ status: "loading", user: null });
    const { container } = render(<HeaderAccount />);
    expect(screen.queryByText("Đăng nhập")).toBeNull();
    expect(container.querySelector("[aria-hidden='true']")).not.toBeNull();
  });

  it("offers sign in and sign up to visitors", () => {
    mockSession.mockReturnValue({ status: "ready", user: null });
    render(<HeaderAccount />);
    expect(screen.getByRole("link", { name: "Đăng nhập" })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("link", { name: "Đăng ký" })).toHaveAttribute("href", "/register");
  });

  it("shows the account menu, with the admin link the server sent", () => {
    mockSession.mockReturnValue({
      status: "ready",
      user: { id: "a1", name: "Gia", email: "g@example.com", role: "ADMIN" },
      adminHref: "/console",
    });
    render(<HeaderAccount />);
    expect(screen.getByTestId("menu")).toHaveTextContent("Gia admin:/console");
  });

  it("shows the word bank link to signed-in readers only", () => {
    mockSession.mockReturnValue({ status: "ready", user: null });
    const { rerender } = render(<HeaderWordBankLink />);
    expect(screen.queryByText("Sổ từ vựng")).toBeNull();

    mockSession.mockReturnValue({ status: "ready", user: { id: "u1", name: "Lan", email: "l@example.com", role: "USER" } });
    rerender(<HeaderWordBankLink />);
    expect(screen.getByRole("link", { name: /Sổ từ vựng/ })).toHaveAttribute("href", "/word-bank");
  });
});

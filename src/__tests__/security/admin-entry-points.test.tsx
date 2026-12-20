import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import robots from "@/app/robots";
import { ADMIN_BASE_PATH, isAdminPath } from "@/lib/admin-route";

vi.mock("@/lib/actions/auth", () => ({ logoutAction: vi.fn() }));

import { UserDropdownMenu } from "@/components/common/user-dropdown-menu";

const user = { id: "u1", name: "Ada Admin", email: "ada@example.com", role: "ADMIN" };

function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: "Tài khoản cá nhân" }));
}

describe("admin entry points", () => {
  it("does not advertise the admin console in robots.txt", () => {
    const text = JSON.stringify(robots());
    expect(text).not.toContain(ADMIN_BASE_PATH);
    expect(text).not.toContain("secure-console");
  });

  it("recognises the admin base path and its children only", () => {
    expect(isAdminPath(ADMIN_BASE_PATH)).toBe(true);
    expect(isAdminPath(`${ADMIN_BASE_PATH}/articles/1/edit`)).toBe(true);
    expect(isAdminPath(`${ADMIN_BASE_PATH}-other`)).toBe(false);
    expect(isAdminPath("/articles")).toBe(false);
  });

  it("shows the admin console link when the server passes adminHref", () => {
    render(<UserDropdownMenu user={user} adminHref={ADMIN_BASE_PATH} />);
    openMenu();
    expect(screen.getByRole("menuitem", { name: /Trang quản trị/ })).toHaveAttribute("href", ADMIN_BASE_PATH);
  });

  it("renders no admin link and no admin path without adminHref", () => {
    const { container } = render(<UserDropdownMenu user={{ ...user, role: "USER" }} />);
    openMenu();
    expect(screen.queryByRole("menuitem", { name: /Trang quản trị/ })).toBeNull();
    expect(container.innerHTML).not.toContain(ADMIN_BASE_PATH);
  });
});

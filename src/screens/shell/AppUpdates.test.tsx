import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import type { UpdaterStatus } from "../../ipc/bindings/UpdaterStatus";
import { MemoryRouter } from "react-router";
import {
  AppUpdates,
  type AppUpdateServices,
  UpdatePrompt,
  useStartupUpdateCheck,
} from "./AppUpdates";

const STATUS: UpdaterStatus = {
  configured: true,
  auto_check: false,
  last_checked: null,
  available: null,
};
const UPDATE = {
  version: "0.2.0",
  current_version: "0.1.0",
  notes: "Faster lessons\n<b>not html</b>",
  date: null,
};

function services(over: Partial<AppUpdateServices> = {}): AppUpdateServices {
  return {
    status: vi.fn(() => Promise.resolve(STATUS)),
    setAutoCheck: vi.fn((on: boolean) => Promise.resolve({ ...STATUS, auto_check: on })),
    check: vi.fn(() => Promise.resolve(UPDATE)),
    install: vi.fn((onProgress: (p: { downloaded: number; total: number | null }) => void) => {
      onProgress({ downloaded: 50, total: 100 });
      return new Promise<void>(() => undefined);
    }),
    ...over,
  };
}

function wrap(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
}

describe("AppUpdates", () => {
  it("checks only when asked and installs only after the learner chooses", async () => {
    const s = services();
    const { container } = wrap(<AppUpdates services={s} version="0.1.0" />);
    const button = await screen.findByRole("button", { name: "Check for an app update" });
    await waitFor(() => expect(button).toBeEnabled());
    expect(s.check).not.toHaveBeenCalled();
    await userEvent.click(button);
    expect(await screen.findByText(/Version 0.2.0 is ready to install/)).toBeInTheDocument();
    expect(screen.getByText(/<b>not html<\/b>/)).toBeInTheDocument();
    expect(s.install).not.toHaveBeenCalled();
    expect((await axe(container)).violations).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Install and restart" }));
    expect(await screen.findByText("Downloading… 50%")).toBeInTheDocument();
  });

  it("says when the app is up to date, and saves the automatic check choice", async () => {
    const s = services({ check: vi.fn(() => Promise.resolve(null)) });
    wrap(<AppUpdates services={s} version="0.1.0" />);
    const auto = await screen.findByRole("checkbox", {
      name: /Check for app updates when KGPractica starts/,
    });
    await waitFor(() => expect(auto).toBeEnabled());
    expect(auto).not.toBeChecked();
    await userEvent.click(auto);
    expect(s.setAutoCheck).toHaveBeenCalledWith(true);
    await waitFor(() => expect(auto).toBeChecked());
    await userEvent.click(screen.getByRole("button", { name: "Check for an app update" }));
    expect(await screen.findByText(/You have the newest version/)).toBeInTheDocument();
  });

  it("explains a refused install (open assessment) and offline checks", async () => {
    const s = services({
      install: vi.fn(() =>
        Promise.reject({ code: "invalid_argument", message: "an assessment is still open" }),
      ),
    });
    wrap(<AppUpdates services={s} version="0.1.0" />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Check for an app update" })).toBeEnabled(),
    );
    await userEvent.click(screen.getByRole("button", { name: "Check for an app update" }));
    await userEvent.click(await screen.findByRole("button", { name: "Install and restart" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("says when this build has no updater", async () => {
    wrap(
      <AppUpdates
        services={services({ status: () => Promise.resolve({ ...STATUS, configured: false }) })}
        version="0.1.0"
      />,
    );
    expect(await screen.findByText(/doesn't check for updates/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

function Startup({ s }: { s: AppUpdateServices }) {
  useStartupUpdateCheck(s);
  return null;
}

describe("startup check", () => {
  it("runs once when turned on, and never when off", async () => {
    const on = services({ status: vi.fn(() => Promise.resolve({ ...STATUS, auto_check: true })) });
    wrap(<Startup s={on} />);
    await waitFor(() => expect(on.check).toHaveBeenCalledTimes(1));
    expect(on.install).not.toHaveBeenCalled();

    const off = services();
    wrap(<Startup s={off} />);
    await waitFor(() => expect(off.status).toHaveBeenCalled());
    expect(off.check).not.toHaveBeenCalled();
  });
});

function prompt(s: AppUpdateServices, path = "/home") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <UpdatePrompt services={s} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const ON = { ...STATUS, auto_check: true };

describe("update prompt (ADR-0050)", () => {
  it("asks to install a newer version at start, and installs only when chosen", async () => {
    const s = services({ status: vi.fn(() => Promise.resolve(ON)) });
    prompt(s);
    const dialog = await screen.findByRole("dialog", {
      name: "A new version of KGPractica is ready",
    });
    expect(dialog).toHaveTextContent("Version 0.2.0 is ready. You have 0.1.0.");
    expect(dialog).toHaveTextContent("<b>not html</b>");
    expect(s.install).not.toHaveBeenCalled();
    expect((await axe(document.body)).violations).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Install and restart" }));
    expect(s.install).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Downloading… 50%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Later" })).toBeDisabled();
  });

  it("goes away with Later or Escape, and says nothing when up to date or offline", async () => {
    const s = services({ status: vi.fn(() => Promise.resolve(ON)) });
    prompt(s);
    await userEvent.click(await screen.findByRole("button", { name: "Later" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    const esc = services({ status: vi.fn(() => Promise.resolve(ON)) });
    const { unmount } = prompt(esc);
    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    unmount();

    const none = services({
      status: vi.fn(() => Promise.resolve(ON)),
      check: vi.fn(() => Promise.resolve(null)),
    });
    prompt(none);
    await waitFor(() => expect(none.check).toHaveBeenCalled());
    const offline = services({
      status: vi.fn(() => Promise.resolve(ON)),
      check: vi.fn(() => Promise.reject({ code: "network", message: "offline" })),
    });
    prompt(offline);
    await waitFor(() => expect(offline.check).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("waits while a checkpoint is open", async () => {
    const s = services({ status: vi.fn(() => Promise.resolve(ON)) });
    prompt(s, "/learn/m1/quiz");
    await waitFor(() => expect(s.check).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the install error and lets the learner try again", async () => {
    const s = services({
      status: vi.fn(() => Promise.resolve(ON)),
      install: vi.fn(() => Promise.reject({ code: "network", message: "offline" })),
    });
    prompt(s);
    await userEvent.click(await screen.findByRole("button", { name: "Install and restart" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Install and restart" })).toBeEnabled();
  });
});

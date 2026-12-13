import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CunninghamProvider } from "@gouvfr-lasuite/ui-components";
import { ContactChip } from "./index";

vi.mock("react-i18next", () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

let contactsEnabled = true;
vi.mock("@/features/providers/config", () => ({
    useConfig: () => ({ CONTACTS_ENABLED: contactsEnabled }),
}));

const addToast = vi.fn();
vi.mock("@/features/ui/components/toaster", () => ({
    addToast: (node: ReactNode) => addToast(node),
    ToasterItem: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const JEAN = { name: "Jean Dupont", email: "jean.dupont@brigny.example" };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
});
let answerAdd = async (): Promise<Response> => json(201, {});
const fetchMock = vi.fn(async () => answerAdd());
const addRequests = () => fetchMock.mock.calls.map(
    (call: unknown[]) => JSON.parse(String((call[1] as RequestInit).body))
);

const mounted: { root: Root, container: HTMLElement }[] = [];

/** Renders the chip of *contact* and opens its popover. */
const openPopover = async (contact: { name: string | null, email: string }, isUser = false) => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted.push({ root, container });
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    await act(async () => {
        root.render(
            <QueryClientProvider client={queryClient}>
                <CunninghamProvider>
                    <ContactChip contact={contact} isUser={isUser} />
                </CunninghamProvider>
            </QueryClientProvider>
        );
    });
    await act(async () => {
        container.querySelector<HTMLButtonElement>(".contact-chip__content")!.click();
    });
};

const addButton = () => Array.from(document.querySelectorAll<HTMLButtonElement>(".contact-popover__actions button"))[0];

const click = async (button: HTMLButtonElement) => {
    await act(async () => {
        button.click();
        await new Promise((resolve) => setTimeout(resolve, 10));
    });
};

/** What a toast would display of `node`. */
const textOf = async (node: ReactNode) => {
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => {
        root.render(<>{node}</>);
    });
    const text = container.textContent;
    act(() => root.unmount());
    return text;
};

describe("ContactPopover, add to contacts", () => {
    beforeEach(() => {
        vi.stubGlobal("fetch", fetchMock);
        contactsEnabled = true;
        answerAdd = async () => json(201, {});
    });

    afterEach(() => {
        act(() => {
            mounted.splice(0).forEach(({ root, container }) => {
                root.unmount();
                container.remove();
            });
        });
        vi.clearAllMocks();
        vi.unstubAllGlobals();
    });

    it("adds the address with its name, once", async () => {
        await openPopover(JEAN);

        await click(addButton());

        expect(addRequests()).toEqual([{ email: JEAN.email, name: JEAN.name }]);
        expect(await textOf(addToast.mock.calls[0][0])).toBe("{{email}} added to your contacts.");
        expect(addButton().textContent).toContain("In your contacts");
        expect(addButton().disabled).toBe(true);
    });

    it("tells when the address already was in the contacts", async () => {
        answerAdd = async () => json(200, {});
        await openPopover(JEAN);

        await click(addButton());

        expect(await textOf(addToast.mock.calls[0][0])).toBe("{{email}} is already in your contacts.");
    });

    it("leaves out a name made of the address", async () => {
        await openPopover({ name: "jean.dupont", email: JEAN.email });

        await click(addButton());

        expect(addRequests()).toEqual([{ email: JEAN.email, name: "" }]);
    });

    it("tells when Contacts refuses", async () => {
        answerAdd = async () => json(503, { detail: "The address book is unavailable." });
        await openPopover(JEAN);

        await click(addButton());

        expect(await textOf(addToast.mock.calls[0][0])).toBe("{{email}} could not be added to your contacts.");
        expect(addButton().disabled).toBe(false);
    });

    it("is not offered for the user's own address", async () => {
        await openPopover(JEAN, true);

        expect(addButton()).toBeUndefined();
    });

    it("is not offered when Contacts is off", async () => {
        contactsEnabled = false;
        await openPopover(JEAN);

        expect(addButton()).toBeUndefined();
    });
});

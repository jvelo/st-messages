import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CunninghamProvider } from "@gouvfr-lasuite/ui-components";
import type { AddressBookEntry } from "@/features/api/gen";
import { ContactChip } from "./index";

vi.mock("react-i18next", () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

let contactsEnabled = true;
let contactsFrontendUrl: string | undefined;
vi.mock("@/features/providers/config", () => ({
    useConfig: () => ({ CONTACTS_ENABLED: contactsEnabled, CONTACTS_FRONTEND_URL: contactsFrontendUrl }),
}));

const addToast = vi.fn();
vi.mock("@/features/ui/components/toaster", () => ({
    addToast: (node: ReactNode) => addToast(node),
    ToasterItem: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const JEAN = { name: "Jean Dupont", email: "jean.dupont@brigny.example" };
const JEAN_CONTACT: AddressBookEntry = {
    id: "11111111-1111-1111-1111-111111111111",
    kind: "individual",
    name: "Jean Dupont",
    email: JEAN.email,
    members_count: null,
    is_organization: false,
    is_editable: true,
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
});
/** The contact the address book holds for the address, if any. */
let answerLookup = async (): Promise<Response> => json(200, { contact: null });
let answerAdd = async (): Promise<Response> => json(201, JEAN_CONTACT);
let answerUpdate = async (): Promise<Response> => json(200, JEAN_CONTACT);
const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") return answerAdd();
    if (init?.method === "PATCH") return answerUpdate();
    return answerLookup();
});
const requests = (method: string) => fetchMock.mock.calls
    .filter(([, init]) => (init?.method ?? "GET") === method)
    .map(([url, init]) => ({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined }));

const mounted: { root: Root, container: HTMLElement }[] = [];

/** Lets the pending requests and the query cache notifications through. */
const settle = () => act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
});

/** Renders the chip of *contact*, and opens its popover unless told not to. */
const renderChip = async (
    contact: { name: string | null, email: string },
    { isUser = false, open = true }: { isUser?: boolean, open?: boolean } = {},
) => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted.push({ root, container });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    await act(async () => {
        root.render(
            <QueryClientProvider client={queryClient}>
                <CunninghamProvider>
                    <ContactChip contact={contact} isUser={isUser} />
                </CunninghamProvider>
            </QueryClientProvider>
        );
    });
    if (!open) return;
    await act(async () => {
        container.querySelector<HTMLButtonElement>(".contact-chip__content")!.click();
    });
    await settle();
};

const actionButton = (label: string) => document.querySelector<HTMLButtonElement>(
    `.contact-popover__identity-actions button[aria-label="${label}"]`
);
const nameInput = () => document.querySelector<HTMLInputElement>(".contact-popover__name-input");
const shownName = () => document.querySelector(".contact-popover__identity-name")?.textContent ?? null;
const submitButton = () => document.querySelector<HTMLButtonElement>(
    'form.contact-popover__identity .contact-popover__identity-actions button[type="submit"]'
);
const isOpen = () => document.querySelector(".contact-popover") !== null;

const click = async (button: HTMLElement) => {
    await act(async () => {
        button.click();
    });
    await settle();
};

const typeInto = async (input: HTMLInputElement, text: string) => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
        setValue.call(input, text);
        input.dispatchEvent(new Event("input", { bubbles: true }));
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

describe("ContactPopover, the address book of the user", () => {
    beforeEach(() => {
        vi.stubGlobal("fetch", fetchMock);
        contactsEnabled = true;
        contactsFrontendUrl = undefined;
        answerLookup = async () => json(200, { contact: null });
        answerAdd = async () => json(201, JEAN_CONTACT);
        answerUpdate = async () => json(200, JEAN_CONTACT);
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

    it("is looked up once the popover opens, not for every chip", async () => {
        await renderChip(JEAN, { open: false });

        expect(requests("GET")).toEqual([]);
    });

    it("adds an address it does not hold, under the name chosen", async () => {
        await renderChip(JEAN);

        expect(new URL(requests("GET")[0].url, window.location.origin).searchParams.get("email")).toBe(JEAN.email);
        expect(actionButton("Edit the contact")).toBeNull();
        await click(actionButton("Add to contacts")!);
        // The name turns into the field, the address staying below.
        expect(shownName()).toBeNull();
        expect(nameInput()!.value).toBe(JEAN.name);
        expect(document.activeElement).toBe(nameInput());
        expect(document.querySelector("form .contact-popover__identity-email span")?.textContent).toBe(JEAN.email);
        expect(submitButton()!.getAttribute("aria-label")).toBe("Add to contacts");
        await typeInto(nameInput()!, " Jean Dupont (DSI) ");
        await click(submitButton()!);

        expect(requests("POST").map(({ body }) => body)).toEqual([
            { email: JEAN.email, name: "Jean Dupont (DSI)" },
        ]);
        expect(await textOf(addToast.mock.calls[0][0])).toBe("{{email}} added to your contacts.");
        // Now in the address book: renamed, not added again.
        expect(nameInput()).toBeNull();
        expect(shownName()).toBe(JEAN.name);
        expect(actionButton("Add to contacts")).toBeNull();
        expect(actionButton("Edit the contact")).not.toBeNull();
    });

    it("gives up the edit, with its button or Escape, the popover staying open", async () => {
        answerLookup = async () => json(200, { contact: JEAN_CONTACT });
        await renderChip(JEAN);

        await click(actionButton("Edit the contact")!);
        await typeInto(nameInput()!, "Someone else");
        await click(actionButton("Cancel")!);
        expect(nameInput()).toBeNull();
        expect(shownName()).toBe(JEAN.name);

        await click(actionButton("Edit the contact")!);
        expect(nameInput()!.value).toBe(JEAN.name);
        await act(async () => {
            nameInput()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(nameInput()).toBeNull();
        expect(isOpen()).toBe(true);
        expect(requests("PATCH")).toEqual([]);
    });

    it("prefills no name made of the address", async () => {
        await renderChip({ name: "jean.dupont", email: JEAN.email });

        await click(actionButton("Add to contacts")!);

        expect(nameInput()!.value).toBe("");
    });

    it("tells when the address already was in the contacts", async () => {
        answerAdd = async () => json(200, JEAN_CONTACT);
        await renderChip(JEAN);

        await click(actionButton("Add to contacts")!);
        await click(submitButton()!);

        expect(await textOf(addToast.mock.calls[0][0])).toBe("{{email}} is already in your contacts.");
    });

    it("tells when Contacts refuses, the form left open", async () => {
        answerAdd = async () => json(503, { detail: "The address book is unavailable." });
        await renderChip(JEAN);

        await click(actionButton("Add to contacts")!);
        await click(submitButton()!);

        expect(await textOf(addToast.mock.calls[0][0])).toBe("{{email}} could not be added to your contacts.");
        expect(nameInput()).not.toBeNull();
    });

    it("renames a contact it holds, as soon as the popover opens", async () => {
        answerLookup = async () => json(200, { contact: { ...JEAN_CONTACT, name: "Jean D." } });
        answerUpdate = async () => json(200, { ...JEAN_CONTACT, name: "Jean Dupont (DSI)" });
        await renderChip(JEAN);

        expect(actionButton("Add to contacts")).toBeNull();
        await click(actionButton("Edit the contact")!);
        expect(nameInput()!.value).toBe("Jean D.");
        expect(submitButton()!.getAttribute("aria-label")).toBe("Save");
        await typeInto(nameInput()!, "Jean Dupont (DSI)");
        await click(submitButton()!);

        expect(requests("PATCH").map(({ url, body }) => ({ path: new URL(url, window.location.origin).pathname, body }))).toEqual([{
            path: `/api/v1.0/address-book/contacts/${JEAN_CONTACT.id}/`,
            body: { name: "Jean Dupont (DSI)" },
        }]);
        expect(await textOf(addToast.mock.calls[0][0])).toBe("The contact {{email}} is updated.");
        expect(nameInput()).toBeNull();
        expect(shownName()).toBe("Jean Dupont (DSI)");
    });

    it("shows the name of the contact it holds rather than the mailbox's", async () => {
        answerLookup = async () => json(200, { contact: { ...JEAN_CONTACT, name: "Jean (DSI)" } });
        await renderChip(JEAN);

        expect(shownName()).toBe("Jean (DSI)");
        expect(document.querySelector(".contact-popover__identity p")?.getAttribute("title")).toBe("Jean (DSI)");
    });

    it("shows the mailbox's name for an address it does not hold", async () => {
        await renderChip(JEAN);

        expect(shownName()).toBe(JEAN.name);
    });

    it("shows the mailbox's name while it is unavailable", async () => {
        answerLookup = async () => json(503, { detail: "The address book is unavailable." });
        await renderChip(JEAN);

        expect(shownName()).toBe(JEAN.name);
    });

    it("keeps a contact from losing its name", async () => {
        answerLookup = async () => json(200, { contact: JEAN_CONTACT });
        await renderChip(JEAN);

        await click(actionButton("Edit the contact")!);
        await typeInto(nameInput()!, "  ");

        expect(submitButton()!.disabled).toBe(true);
    });

    it("tells a contact it holds but the user may not edit", async () => {
        answerLookup = async () => json(200, { contact: { ...JEAN_CONTACT, is_organization: true, is_editable: false } });
        await renderChip(JEAN);

        expect(actionButton("Add to contacts")).toBeNull();
        expect(actionButton("Edit the contact")).toBeNull();
        expect(document.querySelector('.contact-popover__in-contacts[aria-label="In your contacts"]')).not.toBeNull();
    });

    it("opens the full card of the contact in Contacts, in another tab", async () => {
        contactsFrontendUrl = "https://contacts.example/";
        answerLookup = async () => json(200, { contact: JEAN_CONTACT });
        await renderChip(JEAN);

        const link = document.querySelector<HTMLAnchorElement>(".contact-popover__open-contact")!;

        expect(link.getAttribute("href")).toBe(`https://contacts.example/contacts/${JEAN_CONTACT.id}`);
        expect(link.target).toBe("_blank");
        expect(link.rel).toBe("noopener noreferrer");
    });

    it("links to no card for an address it does not hold", async () => {
        contactsFrontendUrl = "https://contacts.example";
        await renderChip(JEAN);

        expect(document.querySelector(".contact-popover__open-contact")).toBeNull();
    });

    it("offers nothing while it is unavailable", async () => {
        answerLookup = async () => json(503, { detail: "The address book is unavailable." });
        await renderChip(JEAN);

        expect(document.querySelector(".contact-popover__identity-actions")).toBeNull();
    });

    it("is not looked up for the user's own address", async () => {
        await renderChip(JEAN, { isUser: true });

        expect(requests("GET")).toEqual([]);
        expect(document.querySelector(".contact-popover__identity-actions")).toBeNull();
    });

    it("is not looked up when Contacts is off", async () => {
        contactsEnabled = false;
        await renderChip(JEAN);

        expect(requests("GET")).toEqual([]);
        expect(document.querySelector(".contact-popover__identity-actions")).toBeNull();
    });
});

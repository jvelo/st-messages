import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, IconSize, IconType } from "@gouvfr-lasuite/ui-components";
import {
    AddressBookEntry,
    Correspondent,
    useAddressBookAddContact,
    useAddressBookUpdateContact,
} from "@/features/api/gen";
import MailHelper from "@/features/utils/mail-helper";
import { Icon } from "@/features/ui/components/icon";
import { addToast, ToasterItem } from "@/features/ui/components/toaster";
import { useRememberAddressBookContact } from "./use-address-book-contact";

type AddressBookContactFormProps = {
    contact: Pick<Correspondent, "name" | "email">;
    /** The contact holding the address, to rename; null to add the address. */
    entry: AddressBookEntry | null;
    /** The avatar and the address of the identity row, kept as they are. */
    avatar: ReactNode;
    email: ReactNode;
    onClose: () => void;
};

/**
 * The identity row of the popover, its name made editable: adds the address
 * to the personal contacts of whoever uses it, from any mailbox, under the
 * name they choose; or renames the contact holding it. Contacts keeps the
 * address book: the other details of the contact are edited there.
 */
export const AddressBookContactForm = ({ contact, entry, avatar, email, onClose }: AddressBookContactFormProps) => {
    const { t } = useTranslation();
    const remember = useRememberAddressBookContact();
    const [name, setName] = useState(() => {
        if (entry) return entry.name;
        // A name made of the address would only hide it in Contacts.
        return MailHelper.isNameMadeUp(contact.name, contact.email) ? "" : (contact.name ?? "");
    });
    const notify = (type: "info" | "error", message: string) => addToast(
        <ToasterItem type={type}>
            <span>{message}</span>
        </ToasterItem>
    );

    const addContactMutation = useAddressBookAddContact({
        mutation: {
            onSuccess: (response) => {
                if (response.status !== 200 && response.status !== 201) return;
                remember(contact.email, response.data);
                notify("info", response.status === 201
                    ? t("{{email}} added to your contacts.", { email: contact.email })
                    : t("{{email}} is already in your contacts.", { email: contact.email }));
                onClose();
            },
            onError: () => notify("error", t("{{email}} could not be added to your contacts.", { email: contact.email })),
        },
    });
    const updateContactMutation = useAddressBookUpdateContact({
        mutation: {
            onSuccess: (response) => {
                if (response.status !== 200) return;
                remember(contact.email, response.data);
                notify("info", t("The contact {{email}} is updated.", { email: contact.email }));
                onClose();
            },
            onError: () => notify("error", t("The contact {{email}} could not be updated.", { email: contact.email })),
        },
    });
    const isPending = addContactMutation.isPending || updateContactMutation.isPending;
    // Without a name, a new contact shows its address; a contact keeps one.
    const canSubmit = !isPending && (entry === null || name.trim().length > 0);
    const submitLabel = entry ? t("Save") : t("Add to contacts");

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!canSubmit) return;
        if (entry) {
            updateContactMutation.mutate({ contactId: entry.id, data: { name: name.trim() } });
        } else {
            addContactMutation.mutate({ data: { email: contact.email, name: name.trim() } });
        }
    };

    // Escape gives up the edit, the popover staying open.
    const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
    };

    return (
        <form className="contact-popover__identity" onSubmit={handleSubmit}>
            {avatar}
            <div className="contact-popover__identity-info">
                <input
                    className="contact-popover__name-input"
                    aria-label={t("Name")}
                    placeholder={t("Name")}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    onKeyDown={handleKeyDown}
                    onFocus={(event) => event.currentTarget.select()}
                    maxLength={255}
                    autoComplete="off"
                    autoFocus
                />
                {email}
            </div>
            <div className="contact-popover__identity-actions">
                <Button
                    type="button"
                    size="small"
                    color="neutral"
                    variant="tertiary"
                    aria-label={t("Cancel")}
                    title={t("Cancel")}
                    icon={<Icon name="close" type={IconType.OUTLINED} size={IconSize.SMALL} />}
                    onClick={onClose}
                />
                <Button
                    type="submit"
                    size="small"
                    aria-label={submitLabel}
                    title={submitLabel}
                    icon={<Icon name="check" type={IconType.OUTLINED} size={IconSize.SMALL} />}
                    disabled={!canSubmit}
                />
            </div>
        </form>
    );
};

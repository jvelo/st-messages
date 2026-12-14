import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button, Input } from "@gouvfr-lasuite/ui-components";
import {
    AddressBookEntry,
    Correspondent,
    useAddressBookAddContact,
    useAddressBookUpdateContact,
} from "@/features/api/gen";
import MailHelper from "@/features/utils/mail-helper";
import { addToast, ToasterItem } from "@/features/ui/components/toaster";
import { useRememberAddressBookContact } from "./use-address-book-contact";

type AddressBookContactFormProps = {
    contact: Pick<Correspondent, "name" | "email">;
    /** The contact holding the address, to rename; null to add the address. */
    entry: AddressBookEntry | null;
    onClose: () => void;
};

/**
 * Adds the address to the personal contacts of whoever uses the form, from
 * any mailbox, under the name they choose; or renames the contact holding
 * it. Contacts keeps the address book: the other details of the contact are
 * edited there.
 */
export const AddressBookContactForm = ({ contact, entry, onClose }: AddressBookContactFormProps) => {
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

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!canSubmit) return;
        if (entry) {
            updateContactMutation.mutate({ contactId: entry.id, data: { name: name.trim() } });
        } else {
            addContactMutation.mutate({ data: { email: contact.email, name: name.trim() } });
        }
    };

    return (
        <form className="contact-popover__form" onSubmit={handleSubmit}>
            <Input
                label={t("Name")}
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={255}
                fullWidth
                autoFocus
            />
            <div className="contact-popover__form-actions">
                <Button type="button" size="small" color="neutral" variant="secondary" onClick={onClose}>
                    {t("Cancel")}
                </Button>
                <Button type="submit" size="small" disabled={!canSubmit}>
                    {entry ? t("Save") : t("Add to contacts")}
                </Button>
            </div>
        </form>
    );
};

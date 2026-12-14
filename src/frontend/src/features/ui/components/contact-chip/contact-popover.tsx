import { Correspondent } from "@/features/api/gen";
import { Button, IconSize, IconType, UserAvatar } from "@gouvfr-lasuite/ui-components";
import { Icon } from "@/features/ui/components/icon";
import { Popover, PopoverProps } from "react-aria-components";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import clsx from "clsx";
import { handle } from "@/features/utils/errors";
import MailHelper from "@/features/utils/mail-helper";
import { useConfig } from "@/features/providers/config";
import { AddressBookContactForm } from "./address-book-contact-form";
import { useAddressBookContact, type AddressBookContact } from "./use-address-book-contact";
import type { ContactChipDeliveryStatus, ContactChipDeliveryAction } from "./index";

type ContactPopoverProps = PopoverProps & {
    contact: Pick<Correspondent, "name" | "email">;
    senderUserName?: string | null;
    deliveryStatus?: ContactChipDeliveryStatus;
    deliveryActions?: ContactChipDeliveryAction[];
    // The address of the user, not to be added to their own contacts.
    isUser?: boolean;
};

type StatusVariant = 'error' | 'warning' | 'neutral';

const getStatusConfig = (
    status: ContactChipDeliveryStatus['status'],
    t: (key: string) => string
): { icon: string; variant: StatusVariant; label: string } | null => {
    switch (status) {
        case 'undelivered':
            return { icon: 'error', variant: 'error', label: t('Delivery failed') };
        case 'delivering':
            return { icon: 'schedule', variant: 'warning', label: t('Delivering') };
        case 'cancelled':
            return { icon: 'cancel', variant: 'neutral', label: t('Delivery cancelled') };
        // Don't show anything for delivered - keep it discreet
        default:
            return null;
    }
};

export const ContactPopover = ({ contact, senderUserName, deliveryStatus, deliveryActions, isUser = false, ...popoverProps }: ContactPopoverProps) => (
    <Popover {...popoverProps}>
        {/* Only rendered while open: the address book is not looked up
            for every chip of a thread. */}
        <ContactCard
            contact={contact}
            senderUserName={senderUserName}
            deliveryStatus={deliveryStatus}
            deliveryActions={deliveryActions}
            isUser={isUser}
        />
    </Popover>
);

type ContactCardProps = Omit<ContactPopoverProps, keyof PopoverProps>;

const ContactCard = ({ contact, senderUserName, deliveryStatus, deliveryActions, isUser = false }: ContactCardProps) => {
    const { t } = useTranslation();
    const [copied, setCopied] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    // The user's own address is not added to their own contacts.
    const addressBook = useAddressBookContact(contact.email, !isUser);
    const timeoutRef = useRef<NodeJS.Timeout | null>(null);

    const handleCopy = async (event: React.MouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        event.stopPropagation();
        try {
            await navigator.clipboard.writeText(contact.email);
            setCopied(true);
            timeoutRef.current = setTimeout(() => setCopied(false), 1000);
        } catch (error) {
            handle(new Error('Failed to copy email.'), { extra: { error } });
        }
    };

    // Cleanup timeout on unmount
    useEffect(() => () => {
        if (timeoutRef.current) {
            clearTimeout(timeoutRef.current);
        }
    }, []);

    const statusConfig = deliveryStatus ? getStatusConfig(deliveryStatus.status, t) : null;
    const showDeliverySection = statusConfig !== null;

    // The name the user gave in their address book, else the one the mailbox
    // knows the address by.
    const name = addressBook.entry?.name || contact.name;
    const avatar = <UserAvatar fullName={name || contact.email} size="large" />;
    const email = (
        <button type="button" className="contact-popover__identity-email" onClick={handleCopy}>
            <span>{contact.email}</span>
            <Icon name={copied ? 'check' : 'copy'} className="contact-popover__copy-icon" type={IconType.OUTLINED} size={IconSize.SMALL} />
        </button>
    );

    return (
        <div className="contact-popover">
            {isEditing && addressBook.entry !== undefined ? (
                // The name, edited in place.
                <AddressBookContactForm
                    contact={contact}
                    entry={addressBook.entry}
                    avatar={avatar}
                    email={email}
                    onClose={() => setIsEditing(false)}
                />
            ) : (
                <div className="contact-popover__identity">
                    {avatar}
                    <div className="contact-popover__identity-info">
                        <p title={name || contact.email}>
                            <strong className="contact-popover__identity-name">{name || MailHelper.splitEmail(contact.email)?.[0] || contact.email}</strong>
                        </p>
                        {email}
                    </div>
                    <AddressBookActions addressBook={addressBook} onEdit={() => setIsEditing(true)} />
                </div>
            )}
            {senderUserName && (
                <div className="contact-popover__sender-user">
                    <Icon name="person" type={IconType.FILLED} size={IconSize.SMALL} className="contact-popover__sender-user-icon" />
                    <span>{t('Sent by {{name}}', { name: senderUserName })}</span>
                </div>
            )}
            {showDeliverySection && statusConfig && (
                <div className="contact-popover__delivery">
                    <div className="contact-popover__delivery-row">
                        <div className="contact-popover__delivery-info">
                            <Icon
                                name={statusConfig.icon}
                                type={IconType.OUTLINED}
                                size={IconSize.SMALL}
                                className={clsx("contact-popover__delivery-icon", `contact-popover__delivery-icon--${statusConfig.variant}`)}
                            />
                            <span className="contact-popover__delivery-label">{statusConfig.label}</span>
                        </div>
                        {deliveryActions && deliveryActions.length > 0 && (
                        <div className="contact-popover__delivery-actions">
                            {deliveryActions.map((action, index) => (
                                <Button
                                    key={index}
                                    size="nano"
                                    color="neutral"
                                    variant="secondary"
                                    onClick={action.onClick}
                                >
                                    {action.label}
                                </Button>
                            ))}
                        </div>
                        )}
                    </div>
                    {deliveryStatus?.message && (
                        <details className="contact-chip__delivery-logs">
                            <summary>{t('Show logs')}</summary>
                            <pre>{deliveryStatus.message}</pre>
                        </details>
                    )}
                </div>
            )}
        </div>
    );
};

type AddressBookActionsProps = {
    addressBook: AddressBookContact;
    onEdit: () => void;
};

/**
 * What the user can do with the address in their address book, once it is
 * known whether it holds it: add it, rename it, and open its full card in
 * Contacts.
 */
const AddressBookActions = ({ addressBook, onEdit }: AddressBookActionsProps) => {
    const { t } = useTranslation();
    const config = useConfig();

    if (addressBook.isLoading) {
        // Room kept for the action, so that nothing moves once it is known.
        return <span className="contact-popover__identity-actions contact-popover__identity-actions--pending" aria-hidden="true" />;
    }
    const { entry } = addressBook;
    if (entry === undefined) return null;
    const contactUrl = entry && config.CONTACTS_FRONTEND_URL
        ? `${config.CONTACTS_FRONTEND_URL.replace(/\/+$/, "")}/contacts/${encodeURIComponent(entry.id)}`
        : undefined;

    return (
        <div className="contact-popover__identity-actions">
            {entry === null && (
                <Button
                    size="small"
                    color="neutral"
                    variant="tertiary"
                    aria-label={t("Add to contacts")}
                    title={t("Add to contacts")}
                    icon={<Icon name="person_add" type={IconType.OUTLINED} size={IconSize.SMALL} />}
                    onClick={onEdit}
                />
            )}
            {entry?.is_editable && (
                <Button
                    size="small"
                    color="neutral"
                    variant="tertiary"
                    aria-label={t("Edit the contact")}
                    title={t("Edit the contact")}
                    icon={<Icon name="edit" type={IconType.OUTLINED} size={IconSize.SMALL} />}
                    onClick={onEdit}
                />
            )}
            {entry && !entry.is_editable && (
                // Kept by the organization or synced: edited in Contacts, if at all.
                <span className="contact-popover__in-contacts" title={t("In your contacts")} aria-label={t("In your contacts")} role="img">
                    <Icon name="how_to_reg" type={IconType.OUTLINED} size={IconSize.SMALL} />
                </span>
            )}
            {contactUrl && (
                // The system browser, from the mobile app too.
                <a
                    className="contact-popover__open-contact"
                    href={contactUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t("Open in Contacts")}
                    title={t("Open in Contacts")}
                >
                    <Icon name="open_in_new" type={IconType.OUTLINED} size={IconSize.SMALL} />
                </a>
            )}
        </div>
    );
};

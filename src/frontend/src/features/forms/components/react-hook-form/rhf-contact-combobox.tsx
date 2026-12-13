import { AddressBookEntry, CorrespondentSuggestion, contactsListResponse, getContactsListQueryKey, Mailbox, useAddressBookSearch, useContactsList, useContactsPartialUpdate } from "@/features/api/gen";
import { ComboBox, ComboBoxProps } from "../combobox";
import { useMemo, useState } from "react";
import { IconSize, IconType, ModalSize, Option, UserRow, useModals } from "@gouvfr-lasuite/ui-components";
import { Hide, Show } from "@gouvfr-lasuite/ui-components/icons";
import { Controller, useFormContext } from "react-hook-form";
import MailHelper from "@/features/utils/mail-helper";
import { StringHelper } from "@/features/utils/string-helper";
import clsx from "clsx";
import { keepPreviousData, useQueryClient } from "@tanstack/react-query";
import { Trans, useTranslation } from "react-i18next";
import { Icon } from "@/features/ui/components/icon";
import { HIDE_SUGGESTION_CONFIRMED_KEY } from "@/features/config/constants";
import { useConfig } from "@/features/providers/config";
import { useDebounceCallback } from "@/hooks/use-debounce-callback";
import { isAddressBookPerson, useGroupMembersPick } from "./use-group-members-pick";

type RhfContactComboBoxProps = Omit<ComboBoxProps, 'options' | 'onOptionPick'> & {
    name: string;
    // The mailbox the message is written from: its contacts are suggested,
    // and hidden or shown for everyone using it.
    mailbox: Pick<Mailbox, "id" | "email"> | undefined;
    // Colours the field footer as a warning (Cunningham's Field only knows
    // error / success); the items themselves come through `textItems`.
    warning?: boolean;
    // Told the names of the recipients picked from a suggestion, by address.
    onRecipientsNamed?: (names: Record<string, string>) => void;
    // All the recipients of the message, in every field: the members of a
    // group picked here who are already there are left out.
    getRecipients?: () => string[];
};

type ContactsListQueryKey = ReturnType<typeof getContactsListQueryKey>;

const CONTACTS_STALE_TIME = 5 * 60 * 1000;
const HIDDEN_SUGGESTIONS_LIMIT = 5;
// The address book is searched by Contacts, through the server: once the
// user pauses, and from two characters on, as a single one matches nearly
// everyone.
const ADDRESS_BOOK_SEARCH_DELAY = 300;
const ADDRESS_BOOK_MIN_QUERY_LENGTH = 2;
// Leaves room for the mailbox's own correspondents among the options.
const ADDRESS_BOOK_SEARCH_LIMIT = 6;
const ADDRESS_BOOK_STALE_TIME = 60 * 1000;

// Hiding a suggestion stands for everyone using the mailbox: told once a
// session, unless the browser refuses to remember it.
const isHidingConfirmed = () => {
    try {
        return sessionStorage.getItem(HIDE_SUGGESTION_CONFIRMED_KEY) !== null;
    } catch {
        return false;
    }
};
const rememberHidingConfirmed = () => {
    try {
        sessionStorage.setItem(HIDE_SUGGESTION_CONFIRMED_KEY, "true");
    } catch {
        // Asked again next time.
    }
};

const toOption = ({ name, email }: { name?: string | null, email: string }): Option => ({
    label: email,
    value: email,
    render: () => (
        <UserRow
            fullName={name || undefined}
            email={email}
        />
    ),
});

// A group is picked through an option of its own, never written to.
const GROUP_OPTION_PREFIX = "group:";

const isWritable = (entry: AddressBookEntry) => entry.kind === "group" || isAddressBookPerson(entry);

export const RhfContactComboBox = ({ warning = false, mailbox, onRecipientsNamed, getRecipients, ...props }: RhfContactComboBoxProps) => {
    const { t } = useTranslation();
    const modals = useModals();
    const config = useConfig();
    const { control, setValue } = useFormContext();
    const [searchQuery, setSearchQuery] = useState("");
    const [addressBookQuery, setAddressBookQuery] = useState("");
    const searchAddressBookLater = useDebounceCallback(setAddressBookQuery, ADDRESS_BOOK_SEARCH_DELAY);
    const queryClient = useQueryClient();
    const pickGroupMembers = useGroupMembersPick({ name: props.name, getRecipients, onRecipientsNamed });
    const contactsQuery = useContactsList({ mailbox_id: mailbox?.id }, {
        query: {
            enabled: !!mailbox?.id,
            // The whole list is fetched at once, so it is not worth refetching
            // on every composer opening or tab focus. Sending a message, the
            // only way to add a suggestion, invalidates it.
            staleTime: CONTACTS_STALE_TIME,
        }
    });
    const updateListedContact = (
        queryKey: ContactsListQueryKey,
        id: string,
        update: (contact: CorrespondentSuggestion) => CorrespondentSuggestion,
    ) => {
        queryClient.setQueryData<contactsListResponse>(queryKey, (list) => list && {
            ...list,
            data: list.data.map((contact) => contact.id === id ? update(contact) : contact),
        });
    };
    // Hidden or shown at once, then replaced by the contact the server answers
    // with: the whole list is not fetched again for it. Only that contact gets
    // back to its previous state if the server refuses, another one hidden
    // meanwhile staying hidden.
    const updateContactMutation = useContactsPartialUpdate({
        mutation: {
            onMutate: async ({ id, data, params }) => {
                const queryKey = getContactsListQueryKey({ mailbox_id: params?.mailbox_id });
                await queryClient.cancelQueries({ queryKey });
                const previous = queryClient.getQueryData<contactsListResponse>(queryKey)
                    ?.data.find((contact) => contact.id === id);
                updateListedContact(queryKey, id, (contact) => ({
                    ...contact,
                    is_suggested: data.is_suggested ?? contact.is_suggested,
                }));
                return { queryKey, previous };
            },
            // Hiding an address of the domain gives the mailbox a contact of
            // its own for it, under another id.
            onSuccess: ({ data: updated }, { id }, context) => {
                updateListedContact(context.queryKey, id, () => updated);
            },
            onError: (_error, { id }, context) => {
                const previous = context?.previous;
                if (previous) updateListedContact(context.queryKey, id, () => previous);
            },
        },
    });
    // The whole list is fetched once and searched here, for suggestions that
    // come up as the user types: normalized once, not on each keystroke.
    const searchableContacts = useMemo(
        () => (contactsQuery.data?.data ?? []).map(
            (contact) => StringHelper.toSearchable(contact, contact.name, contact.email)
        ),
        [contactsQuery.data?.data]
    );
    // Matched as the server does: every word, in the name or the address,
    // case and accents aside. Only the first suggestions are offered, so the
    // ones starting with what is typed come first.
    const contacts = useMemo(
        () => StringHelper.search(searchableContacts, searchQuery),
        [searchableContacts, searchQuery]
    );

    const isAddressBookSearchable = config.CONTACTS_ENABLED && searchQuery.length >= ADDRESS_BOOK_MIN_QUERY_LENGTH;
    const addressBookSearch = useAddressBookSearch(
        { q: addressBookQuery, limit: ADDRESS_BOOK_SEARCH_LIMIT },
        {
            query: {
                enabled: config.CONTACTS_ENABLED && addressBookQuery.length >= ADDRESS_BOOK_MIN_QUERY_LENGTH,
                staleTime: ADDRESS_BOOK_STALE_TIME,
                // Contacts unavailable, the mailbox's own suggestions are
                // enough: no point in insisting while the user types.
                retry: false,
                placeholderData: keepPreviousData,
            },
        }
    );
    const addressBookResults = addressBookSearch.data?.status === 200 ? addressBookSearch.data.data : undefined;
    const addressBookEntries = useMemo(() => {
        if (!isAddressBookSearchable || !addressBookResults) return [];
        const entries = addressBookResults.filter(isWritable);
        if (!addressBookSearch.isPlaceholderData) return entries;
        // Found for what was typed before, shown until the results for what
        // is typed now come: only those still matching it.
        return StringHelper.search(
            entries.map((entry) => StringHelper.toSearchable(entry, entry.name, entry.email)),
            searchQuery
        );
    }, [isAddressBookSearchable, addressBookResults, addressBookSearch.isPlaceholderData, searchQuery]);
    const addressBookPeople = useMemo(() => addressBookEntries.filter(isAddressBookPerson), [addressBookEntries]);
    const groupsByValue = useMemo(
        () => new Map(
            addressBookEntries
                .filter((entry) => entry.kind === "group")
                .map((group) => [`${GROUP_OPTION_PREFIX}${group.id}`, group])
        ),
        [addressBookEntries]
    );
    // The address book comes first, Contacts ranking what the user writes to
    // most: a correspondent of the mailbox it holds too is not listed twice.
    const addressBookKeys = useMemo(
        () => new Set(addressBookPeople.map((person) => MailHelper.addressKey(person.email))),
        [addressBookPeople]
    );
    const isInAddressBook = (email: string) => addressBookKeys.has(MailHelper.addressKey(email));

    const contactsOptions = useMemo(
        () => [
            ...addressBookEntries.map((entry) => isAddressBookPerson(entry) ? toOption(entry) : {
                label: entry.name,
                value: `${GROUP_OPTION_PREFIX}${entry.id}`,
                render: () => (
                    <div className="c__user-row">
                        <span className="c__combobox__group-avatar" aria-hidden="true">
                            <Icon name="group" type={IconType.FILLED} size={IconSize.SMALL} />
                        </span>
                        <div className="c__user-row__info">
                            <span className="c__user-row__name">{entry.name}</span>
                            <span className="c__user-row__email">
                                {t("Group of {{count}} members", { count: entry.members_count ?? 0 })}
                            </span>
                        </div>
                    </div>
                ),
            }),
            ...contacts
                .filter(contact => contact.is_suggested && !addressBookKeys.has(MailHelper.addressKey(contact.email)))
                .map(toOption),
        ],
        [addressBookEntries, addressBookKeys, contacts, t]
    );

    // Hidden suggestions only show up when searched for, and the combobox
    // offers them only once no other suggestion matches: a few of them, once
    // the recipients already there are left out.
    const hiddenOptions = useMemo(
        () => searchQuery
            ? contacts
                .filter(contact => !contact.is_suggested && !addressBookKeys.has(MailHelper.addressKey(contact.email)))
                .map(toOption)
            : [],
        [contacts, searchQuery, addressBookKeys]
    );

    // The name a suggestion shows goes with the recipient picked from it:
    // the mailbox may not know this correspondent by any name yet.
    const namesByAddress = useMemo(
        () => new Map(
            [...contacts, ...addressBookPeople]
                .filter((entry) => entry.name)
                .map((entry) => [MailHelper.addressKey(entry.email), entry.name!])
        ),
        [contacts, addressBookPeople]
    );
    const handleOptionPick = (option: Option) => {
        const group = option.value ? groupsByValue.get(option.value) : undefined;
        if (group) {
            void pickGroupMembers(group);
            return true;
        }
        const email = option.value;
        const name = email ? namesByAddress.get(MailHelper.addressKey(email)) : undefined;
        if (email && name) onRecipientsNamed?.({ [MailHelper.normalizeEmailDomain(email)]: name });
        return false;
    };

    const contactsByEmail = useMemo(
        () => new Map(contacts.map(contact => [contact.email, contact])),
        [contacts]
    );

    // For the mailbox the suggestion is listed for: an address of its domain
    // is only hidden or shown for it through that one.
    const setSuggested = (contact: CorrespondentSuggestion, from: Pick<Mailbox, "id">, isSuggested: boolean) => {
        updateContactMutation.mutate({
            id: contact.id,
            data: { is_suggested: isSuggested },
            params: { mailbox_id: from.id },
        });
    };

    const hideContact = async (contact: CorrespondentSuggestion, from: Pick<Mailbox, "id" | "email">) => {
        if (!isHidingConfirmed()) {
            const decision = await modals.confirmationModal({
                titleIcon: <Icon icon={Hide} />,
                title: t("Hide this suggestion?"),
                size: ModalSize.MEDIUM,
                children: (
                    <p>
                        <Trans
                            i18nKey="{{email}} <strong>will no longer be suggested to the people using {{mailbox}}</strong>. It will be suggested again if you write to it."
                            values={{ email: contact.email, mailbox: from.email }}
                        />
                    </p>
                ),
            });
            if (decision !== "yes") return;
            rememberHidingConfirmed();
        }
        setSuggested(contact, from, false);
    };

    const getOptionAction: ComboBoxProps["getOptionAction"] = (option) => {
        const contact = option.value ? contactsByEmail.get(option.value) : undefined;
        // Offered from the address book, hiding it from the mailbox's
        // suggestions would not take it out of the menu.
        if (!mailbox || !contact?.can_change_suggestion || isInAddressBook(contact.email)) return undefined;
        if (contact.is_suggested) {
            return {
                label: t("Hide from suggestions", { email: contact.email }),
                icon: <Icon icon={Hide} />,
                onAction: () => hideContact(contact, mailbox),
            };
        }
        return {
            label: t("Show in suggestions", { email: contact.email }),
            icon: <Icon icon={Show} />,
            onAction: () => setSuggested(contact, mailbox, true),
        };
    };

    return (
        <Controller
            control={control}
            name={props.name}
            render={({ field, fieldState }) => {
                // A caller-provided error state (e.g. a limit computed across
                // several fields) must win over the field's own validation.
                const hasError = !!fieldState.error || props.state === "error";
                return (
                <ComboBox
                    {...field}
                    {...props}
                    className={clsx(props.className, { "c__combobox--warning": warning })}
                    clearable
                    state={hasError ? "error" : "default"}
                    aria-invalid={hasError}
                    value={field.value}
                    valueValidator={MailHelper.isValidEmail}
                    splitValues={MailHelper.splitAddressList}
                    valueTransformer={MailHelper.normalizeEmailDomain}
                    onChange={(value) => setValue(props.name, value, { shouldDirty: true })}
                    onInputChange={(value) => {
                        const query = value.trim();
                        setSearchQuery(query);
                        if (query.length >= ADDRESS_BOOK_MIN_QUERY_LENGTH) {
                            searchAddressBookLater(query);
                        } else {
                            searchAddressBookLater.cancel();
                            setAddressBookQuery(query);
                        }
                    }}
                    options={contactsOptions}
                    onOptionPick={handleOptionPick}
                    fallbackSection={{ title: t("Hidden suggestions"), options: hiddenOptions, limit: HIDDEN_SUGGESTIONS_LIMIT }}
                    getOptionAction={getOptionAction}
                />
                );
            }}
        />
    )
}

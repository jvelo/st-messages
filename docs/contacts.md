# Contacts integration

Messages can work with [Contacts](https://github.com/suiteterritoriale/contacts),
the address book of La Suite. This document describes what Messages asks
Contacts, how it authenticates, and how it behaves when Contacts is
unavailable. The settings are listed in [env.md](env.md#contacts).

## Two kinds of addresses

- **The address book of the user**, kept by Contacts: their personal contacts,
  those of their organization, and groups. It follows the person, whatever
  mailbox they write from. Two people using the same shared mailbox each see
  their own address book.
- **The correspondents of a mailbox**, kept by Messages (the `Correspondent` model):
  every address the mailbox received mail from or wrote to. They are shared
  by everyone using the mailbox, and stay in Messages.

Messages never copies one into the other. Whether an address is in the address
book is known by asking Contacts, comparing addresses.

## What Messages asks Contacts

All calls go through the backend: the frontend never calls Contacts, and never
holds a Contacts credential.

| Messages endpoint | Contacts endpoint | Purpose |
|-------------------|-------------------|---------|
| `GET /api/v1.0/address-book/search/?q=` | `GET /external_api/v1.0/search/` | People and groups matching what the user types in a recipient field. |
| `GET /api/v1.0/address-book/groups/{id}/members/` | `GET /external_api/v1.0/groups/{id}/members/` | The members of a group picked as recipient. |
| `GET /api/v1.0/address-book/contacts/?email=` | `GET /external_api/v1.0/search/` | The contact holding an address, if any: Contacts looks up no address, so its search finds it and Messages keeps the card holding it exactly. An address Contacts only collected is not a contact. |
| `POST /api/v1.0/address-book/contacts/` | `POST /external_api/v1.0/contacts/` | "Add to contacts" on an address. |
| `PATCH /api/v1.0/address-book/contacts/{id}/` | `PATCH /external_api/v1.0/contacts/{id}/` | Renaming a contact of the user, once Contacts offers it. |

Messages never writes to a group, and sends nothing about the mailboxes.

## Recipient suggestions

The recipient field keeps offering the correspondents of the mailbox written
from, searched in the browser as the user types. From two characters on, and
once the user pauses, the address book is searched too. Its people and
groups are listed with the correspondents of the mailbox: those whose name or
address starts with what is typed first, then those with a word starting
with it, then the others, each in alphabetical order of their name, else
their address. An address is never listed twice: its entry of the address
book is the one listed.

The address book answers through the server, later than the mailbox's
correspondents are found. The list waits for it, telling the user so, rather
than changing under their eyes: what was found for the text typed before
stays, as long as it still matches. When Contacts takes longer than a short
delay, or failed, the mailbox's correspondents are listed first instead, and
stay first until the field is cleared, what Contacts finds going after them.

The name a suggestion shows goes with the recipient picked from it, in the
`recipientNames` of the draft. It only names a correspondent the mailbox has
no real name for yet: the name the mailbox already uses is never replaced,
and is the one sent in the headers.

## Groups

A group of the address book is offered among the suggestions, with the
number of its members. Picking it adds its members to the field, never the
group itself, so sending the message asks nothing of Contacts. The user is
told who was added, who was already a recipient, who has no address, and
who could not be added past `MAX_RECIPIENTS_PER_MESSAGE`. Each member comes
with their name, as a person picked from the address book does.

Past `VISIBLE_RECIPIENTS_WARNING_THRESHOLD` addresses in To and Cc, which
every recipient sees, the composer suggests moving them to Bcc, whatever
brought them there: a group, a pasted list, addresses typed one by one.
Nothing moves without the user.

## The address book from a thread

The popover of an address in a thread looks the address up in the address
book of the user when it opens, when Contacts is configured, except on the
user's own address. It then shows the name of the contact holding it, rather
than the one the mailbox knows it by, and its top right corner offers:

- **Add to contacts**, for an address the address book does not hold: the
  address goes to the personal contacts of whoever adds it, whatever mailbox
  the thread belongs to, under the name they choose. The name is prefilled
  with the one the mailbox knows the address by, unless that name is only
  made of the address.
- **Edit the contact**, for a contact of the user's own: its name is changed
  in Contacts. A contact of the organization, or one synced from a
  directory, is only shown as in the user's contacts: Contacts decides who
  edits it.
- **Open in Contacts**, for any contact, when `CONTACTS_FRONTEND_URL` is set:
  its full card, in a new tab of the browser, the system one from the mobile
  app.

## Authentication

`CONTACTS_AUTH_MODE` selects how Messages calls Contacts. Both modes sit behind
the same client (`core.services.contacts`), and Contacts answers with what this
user sees there either way.

- **`token`**: Messages forwards the access token of the user's session, which
  Contacts introspects. Requires `OIDC_STORE_ACCESS_TOKEN` (and
  `OIDC_STORE_REFRESH_TOKEN` past the first token), and the Messages client id
  in the `OIDC_RS_ALLOWED_AUDIENCES` of Contacts. The session may still trust
  a token Contacts already finds expired: on a `401`, Messages refreshes the
  token once and retries.
- **`channel`**: Messages authenticates as itself with a Contacts channel
  (`X-Channel-Id` and `X-API-Key` headers), and names the user with
  `on_behalf_of` (their email). This is the intended production setup, as for
  the calendar. It needs Contacts to accept a channel on the endpoints
  above, which it does not yet.

## When Contacts is unavailable

Contacts is never needed to write or send a message. When it is off,
unreachable, failing or refusing Messages, the address book endpoints answer
`503` and the recipient field keeps offering the mailbox's own
correspondents.

- Each call times out after `CONTACTS_TIMEOUT` seconds.
- Once calls keep failing (timeouts, connection errors, `5xx`), Contacts is
  left alone for `CONTACTS_UNAVAILABLE_COOLDOWN` seconds, so that the
  recipient field does not wait for it on every keystroke. A refused token or
  channel (`401`, `403`) or a throttled user (`429`) only affects that call.
- What the user types never reaches the logs: failures are logged by kind and
  status code, without the URL.

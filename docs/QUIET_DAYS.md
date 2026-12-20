# Quiet Days

A Quiet Day keeps scheduled care and routine care alerts out of a location. Existing and new restrictions apply to the location and every level below it. Collection-wide restrictions apply everywhere, including work with no location. Add a child rule to make another day quiet. A child cannot reopen a parent’s day.

## Example

Suppose two Work Office plants receive fertilizer every 28 days. Both were snoozed until Sunday, December 20. If Sunday is quiet, both move to Monday, December 21, provided that day fits their timing limits. A shelf inside Work Office also closed on Monday moves its task to Tuesday. A home plant can still be due Sunday.

Previously, the scheduler treated a snooze as an exemption. The new calendar keeps the requested date and shows the effective date and the reason for the change. Removing a restriction recalculates open work from the original inputs.

## Set and review a restriction

1. In **Collection Settings** or on a location, open **Quiet Days**. Check the scope and inherited rules.
2. Choose recurring weekdays, one date or an inclusive range. Review the forecast before confirming. If the schedule changed, refresh the review.
3. Review scheduling conflicts separately from planned visits. Use **Resolve conflicts** in the forecast for eligible routine assessments. Use the linked record or the relevant plan for fixed deadlines. See [Conflict review](CARE_DECONFLICTION.md).

The calendar uses local days, including midnight and daylight saving transitions. Inactive rules have no effect. Past single dates and ranges leave the settings list after their last day. They remain in history. Managers control the rules. A broken or circular location hierarchy requires review before scheduling.

## What moves

- Routine assessments use category limits, direction preferences and workload. Watering limits also depend on cadence. Check moisture before watering.
- Snoozes and explicit requests, including reminders and synced dates, can move only to the first later permitted day within bounds. A snooze earlier than the current occurrence does not control that occurrence. A confirmed conflict resolution stays in place until its destination becomes restricted, when another review is required.
- If no safe date fits, the task stays open with a conflict. Fixed treatment, condition, quarantine and protocol deadlines require review. Restrictions never advance a workflow, release quarantine, invent a treatment, or change a seasonal repotting window.
- A missed Friday task stays in **Overdue** with its Friday date. It leaves **Today’s Care**, scheduled bulk actions and the routine digest during a quiet weekend. It returns on the next working day if still open. Record actual care through the appropriate manual record or Quick Care, even on a Quiet Day.

## Notifications and recovery

Routine personal reminders use the linked plant or bloom location when available. Unlinked work uses the collection calendar. Missing plant or bloom links require review. A deferred reminder stays pending. Delivery respects local time and the original recurrence pattern. Missed repeats coalesce. A reminder worker can pass a full batch of deferred entries to find eligible work elsewhere.

The care digest omits restricted work and skips empty messages. It can warn of conflicts over the next six days on an open day. Recorded critical health issues can still trigger a warning through enabled channels during a Quiet Day, subject to access and quiet hours. Warnings are separate from assignments. The worker reserves each delivery before contacting the provider. Review ambiguous delivery failures before retrying to avoid duplicate messages.

Deploy through **Application Updates**. The policy revision reconciles existing open occurrences on access. No schema migration, new service, permission grant or controller installation is needed. Use the standard Phase II recovery procedure for the prior images. Recovery to an older version restores its previous scheduling behavior. Completed care, original requests and confirmed decisions remain in the database.

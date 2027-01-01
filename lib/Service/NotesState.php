<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

/**
 * What belongs to the notes of a call, but not into the shared document: suggestions,
 * what is settled, what stands in the chat, marks of the latest changes, entries
 * that may no longer hold because something else was settled later, whether the text
 * is far behind the voices, who is writing something down right now, and new topics that
 * do not stand in the document yet.
 * src/composables/useLiveNotes.js and src/talk/sharedNotes.js work with it.
 *
 * It comes from the browsers of several people, so only known fields within limits are stored.
 */
class NotesState {
    public const EMPTY = ['suggestions' => [], 'handled' => [], 'sent' => [], 'changes' => [], 'changed' => [], 'isLate' => false, 'writing' => [], 'topics' => []];

    private const KINDS = ['decision', 'task', 'point', 'question'];
    private const MAX_ENTRIES = 2000;
    private const MAX_TEXT = 5000;
    private const MAX_NAME = 255;
    private const MAX_ID = 40;
    /** As in the accounts table of Nextcloud */
    private const MAX_USER_ID = 64;
    private const MAX_WRITING = 100;
    private const MAX_TOPICS = 100;
    private const MAX_SPEECHES = 10;
    /** All of it. Long meetings need about 100 kB. */
    private const MAX_BYTES = 2_000_000;

    /** @return array{suggestions: list<array>, handled: list<list<array>>, sent: list<array{now: array, then: array}>, changes: list<string>, changed: list<array>, isLate: bool, writing: list<array>, topics: list<array{id: string, at: int|float, title: string|null}>}|null null if it is something else */
    public static function clean(mixed $state): ?array {
        if (!is_array($state)) {
            return null;
        }
        $clean = [
            'suggestions' => self::cleanList($state['suggestions'] ?? [], self::cleanNote(...)),
            'handled' => self::cleanList($state['handled'] ?? [], self::cleanGroup(...)),
            'sent' => self::cleanList($state['sent'] ?? [], self::cleanMessage(...)),
            'changes' => self::cleanList($state['changes'] ?? [], fn (mixed $id): ?string => self::isId($id) ? $id : null),
            'changed' => self::cleanList($state['changed'] ?? [], self::cleanChange(...)),
            'isLate' => is_bool($state['isLate'] ?? false) ? $state['isLate'] ?? false : null,
            'writing' => is_array($state['writing'] ?? []) && count($state['writing'] ?? []) <= self::MAX_WRITING ? self::cleanList($state['writing'] ?? [], self::cleanWriting(...)) : null,
            'topics' => is_array($state['topics'] ?? []) && count($state['topics'] ?? []) <= self::MAX_TOPICS ? self::cleanList($state['topics'] ?? [], self::cleanTopic(...)) : null,
        ];
        return in_array(null, $clean, true) || strlen(json_encode($clean, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE)) > self::MAX_BYTES ? null : $clean;
    }

    private static function cleanList(mixed $list, callable $clean): ?array {
        if (!is_array($list) || !array_is_list($list) || count($list) > self::MAX_ENTRIES) {
            return null;
        }
        $result = array_map($clean, $list);
        return in_array(null, $result, true) ? null : $result;
    }

    /** All versions of one note */
    private static function cleanGroup(mixed $versions): ?array {
        return self::cleanList($versions, self::cleanNote(...)) ?: null;
    }

    /** A note as it stands in the document, and as it was sent */
    private static function cleanMessage(mixed $message): ?array {
        if (!is_array($message)) {
            return null;
        }
        $now = self::cleanNote($message['now'] ?? null);
        $then = self::cleanNote($message['then'] ?? null);
        return $now === null || $then === null ? null : ['now' => $now, 'then' => $then];
    }

    /** An entry, how it holds now (null: it was dropped), and who has said that */
    private static function cleanChange(mixed $change): ?array {
        if (!is_array($change) || !is_array($change['quote'] ?? null)) {
            return null;
        }
        $isText = fn (mixed $text, int $longest): bool => is_string($text) && mb_strlen($text) <= $longest;
        $isTime = fn (mixed $at): bool => is_int($at) || is_float($at);
        ['now' => $now, 'at' => $at, 'quote' => $quote] = $change + ['now' => false, 'at' => null];
        $note = self::cleanNote($change['note'] ?? null);
        $person = $change['person'] ?? null;
        $isValid = $note !== null
            && ($now === null || $isText($now, self::MAX_TEXT))
            && ($person === null || $isText($person, self::MAX_NAME))
            && $isTime($at)
            && $isText($quote['name'] ?? null, self::MAX_NAME) && $isTime($quote['at'] ?? null) && $isText($quote['text'] ?? null, self::MAX_TEXT) ;
        $around = self::cleanAround($quote['around'] ?? []);
        if (!$isValid || $around === null) {
            return null;
        }
        return ['note' => $note, 'now' => $now, 'at' => $at, 'quote' => ['name' => $quote['name'], 'at' => $quote['at'], 'text' => $quote['text']] + ($around === [] ? [] : ['around' => $around])]
            + ($person === null ? [] : ['person' => $person]) + (($change['isLeft'] ?? false) === true ? ['isLeft' => true] : []);
    }

    /** What was said before and after it, for the form */
    private static function cleanAround(mixed $speeches): ?array {
        if (!is_array($speeches) || count($speeches) > self::MAX_SPEECHES) {
            return null;
        }
        return self::cleanList($speeches, fn (mixed $speech): ?array => is_array($speech)
            && is_string($speech['name'] ?? null) && mb_strlen($speech['name']) <= self::MAX_NAME
            && is_string($speech['text'] ?? null) && mb_strlen($speech['text']) <= self::MAX_TEXT
            ? ['name' => $speech['name'], 'text' => $speech['text']] + (($speech['isIt'] ?? false) === true ? ['isIt' => true] : [])
            : null);
    }

    /** Somebody has a form open. Others only learn what it is about, not the words. */
    private static function cleanWriting(mixed $entry): ?array {
        if (!is_array($entry)) {
            return null;
        }
        ['id' => $id, 'by' => $by, 'kind' => $kind, 'person' => $person, 'beat' => $beat] = $entry + ['id' => null, 'by' => null, 'kind' => null, 'person' => null, 'beat' => null];
        $isValid = self::isId($id)
            && is_string($by) && mb_strlen($by) <= self::MAX_NAME
            && in_array($kind, self::KINDS, true)
            && is_string($person) && mb_strlen($person) <= self::MAX_NAME
            && is_int($beat);
        return $isValid ? ['id' => $id, 'by' => $by, 'kind' => $kind, 'person' => $person, 'beat' => $beat] : null;
    }

    /** Somebody who helps wants to begin a topic. Without a title they are still typing. It goes as soon as it stands in the document. */
    private static function cleanTopic(mixed $topic): ?array {
        if (!is_array($topic)) {
            return null;
        }
        ['id' => $id, 'at' => $at, 'title' => $title] = $topic + ['id' => null, 'at' => null, 'title' => false];
        $isValid = self::isId($id) && (is_int($at) || is_float($at)) && $at >= 0
            && ($title === null || (is_string($title) && mb_strlen($title) <= self::MAX_NAME));
        return $isValid ? ['id' => $id, 'at' => $at, 'title' => $title] : null;
    }

    private static function cleanNote(mixed $note): ?array {
        if (!is_array($note)) {
            return null;
        }
        ['kind' => $kind, 'text' => $text, 'person' => $person, 'at' => $at] = $note + ['kind' => null, 'text' => null, 'person' => null, 'at' => false];
        $isValid = in_array($kind, self::KINDS, true)
            && is_string($text) && mb_strlen($text) <= self::MAX_TEXT
            && is_string($person) && mb_strlen($person) <= self::MAX_NAME
            && ($at === null || is_int($at) || is_float($at))
            && (!isset($note['id']) || self::isId($note['id']))
            && (!isset($note['userId']) || (is_string($note['userId']) && $note['userId'] !== '' && strlen($note['userId']) <= self::MAX_USER_ID));
        // Only suggestions have an id, and only notes among them are held back
        return $isValid ? ['kind' => $kind, 'text' => $text, 'person' => $person, 'at' => $at] + (isset($note['id']) ? ['id' => $note['id']] : []) + (($note['isHeld'] ?? false) === true ? ['isHeld' => true] : []) + (isset($note['userId']) ? ['userId' => $note['userId']] : []) : null;
    }

    private static function isId(mixed $id): bool {
        return is_string($id) && $id !== '' && strlen($id) <= self::MAX_ID;
    }
}

<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCP\AppFramework\Utility\ITimeFactory;
use OCP\IUserManager;
use Psr\Container\ContainerInterface;
use Psr\Log\LoggerInterface;

/**
 * The agenda of a conversation, from the Agenda Bot. The only place that knows this app: it may be missing, or be another
 * version. Then there is no agenda, and everything else works. Whoever asks has to be in the conversation, the bot does not look.
 *
 * Its table also has rows with chat messages. Never read anything there but the agenda.
 */
class CallAgenda {
    /** Behind it comes the language */
    private const BOT = 'nextcloudapp://agenda_bot/';
    private const SERVICE = 'OCA\\AgendaBot\\Service\\AgendaService';
    private const MAX_ITEMS = 100;
    private const MAX_TITLE = 200;
    /** Whoever plans more has mistyped */
    private const MAX_MINUTES = 600;
    /** The bot may be a moment ahead when it begins with the call */
    private const TOGETHER_S = 5;
    /** A range of times is how a transcript tells who has spoken. Whatever kind of spaces and dashes, they may be changed on their way. */
    private const RANGE = '/\([\s\p{Z}\p{Cf}]*\d\d:\d\d:\d\d[\s\p{Z}\p{Cf}]*[\p{Pd}\x{2212}][\s\p{Z}\p{Cf}]*\d\d:\d\d:\d\d[\s\p{Z}\p{Cf}]*\)/u';

    public function __construct(
        private TalkRooms $rooms,
        private ContainerInterface $container,
        private IUserManager $users,
        private ITimeFactory $time,
        private LoggerInterface $logger,
    ) {}

    /**
     * Times are told as seconds from now, because the clocks of browsers may be wrong.
     *
     * @return array{isActive: bool, language?: string, items: list<array{id: int, number: int, title: string, planned: int|null, startedAgo: int|null, doneAgo: int|null, isDone: bool, isOver: bool}>}
     *   language: of the bot somebody has chosen, "de" says "Agenda" and "de_DE" says "Tagesordnung";
     *   planned: minutes, null if the bot does not tell them;
     *   isActive: the bot listens in this conversation; isOver: finished before this call. An agenda belongs to the
     *   conversation, so the items of last week may still be there.
     */
    public function show(string $token): array {
        $language = $this->rooms->findBotAddress($token, self::BOT);
        if ($language === null) {
            return ['isActive' => false, 'items' => []];
        }
        try {
            $now = $this->time->getTime();
            $began = $this->rooms->callStarted($token) ?? $now;
            $items = $this->container->get(self::SERVICE)->getAgendaItems($token);
            return ['isActive' => true, 'language' => $language, 'items' => array_map(fn (array $item): array => $this->describe($item, $began, $now), array_slice(array_values($items), 0, self::MAX_ITEMS))];
        } catch (\Throwable $e) {
            $this->logger->warning('[Scribe] The Agenda Bot does not tell the agenda: ' . Failure::describe($e));
            return ['isActive' => false, 'items' => []];
        }
    }

    private function describe(array $item, int $began, int $now): array {
        // An item that was opened again keeps the time of its last start, maybe from another day
        $ago = fn (?int $time): ?int => $time === null || $time < $began - self::TOGETHER_S ? null : max(0, $now - $time);
        $isDone = (bool)$item['completed'];
        $doneAgo = $isDone ? $ago($item['completed_at']) : null;
        return [
            'id' => (int)$item['id'],
            'number' => (int)$item['position'],
            'title' => $this->clean((string)$item['title']),
            'planned' => $this->minutes($item['duration'] ?? null),
            'startedAgo' => $ago($item['start_time']),
            'doneAgo' => $doneAgo,
            'isDone' => $isDone,
            'isOver' => $isDone && $doneAgo === null,
        ];
    }

    private function minutes(mixed $planned): ?int {
        return is_int($planned) && $planned >= 1 && $planned <= self::MAX_MINUTES ? $planned : null;
    }

    private function clean(#[\SensitiveParameter] string $title): string {
        // As Talk writes a mention: @anna, or @"user/anna" and @"guest/…"
        $named = preg_replace_callback('/(?<![^\s(,;:])@(?:"(?:users?\/)?([^"]+)"|([\w.\-]+))/u', function (array $match): string {
            $id = $match[1] !== '' ? $match[1] : $match[2];
            return $this->users->getDisplayName($id) ?? $match[0];
        }, $title) ?? $title;
        do { // One may stand in another one
            $before = $named;
            $named = preg_replace(self::RANGE, '', $before) ?? '';
        } while ($named !== $before);
        $plain = trim(preg_replace('/[\s\p{Z}]+/u', ' ', $named) ?? '');
        return $plain === '' ? '…' : mb_substr($plain, 0, self::MAX_TITLE);
    }
}

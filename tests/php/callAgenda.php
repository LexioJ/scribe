<?php
// Run with: php tests/php/callAgenda.php    What does Scribe get to know from the Agenda Bot, and what without it?
declare(strict_types=1);
namespace Psr\Log { interface LoggerInterface { public function warning($m, array $c = []); public function debug($m, array $c = []); } }
namespace Psr\Container { interface ContainerInterface { public function get(string $id); } }
namespace OCP { interface IUserManager { public function getDisplayName(string $uid): ?string; } }
namespace OCP\AppFramework\Utility { interface ITimeFactory { public function getTime(): int; } }
namespace OCA\Talk\Exceptions { class ParticipantNotFoundException extends \Exception {} class RoomNotFoundException extends \Exception {} }
namespace OCA\Talk\Service { class BotService {} class ParticipantService {} }
namespace OCA\Talk { class Manager {} class Webinary { const LOBBY_NONE = 0; } }
namespace {
    foreach (['Failure', 'TalkRooms', 'CallAgenda'] as $class) require __DIR__ . "/../../lib/Service/$class.php";

    $failed = 0;
    function check(string $what, mixed $expected, mixed $found): void {
        global $failed;
        $is = $expected === $found;
        $failed += $is ? 0 : 1;
        echo $is ? "ok   $what\n" : "FAIL $what\n     expected " . json_encode($expected, JSON_UNESCAPED_UNICODE) . "\n     found    " . json_encode($found, JSON_UNESCAPED_UNICODE) . "\n";
    }

    const NOW = 1_800_000_000;
    const BEGAN = NOW - 1800;
    final class Server implements \Psr\Container\ContainerInterface, \Psr\Log\LoggerInterface, \OCP\IUserManager, \OCP\AppFramework\Utility\ITimeFactory {
        public array $log = [];
        public array $asked = [];
        public ?int $began = BEGAN;
        /** address => switched on */
        public array $bots = ['nextcloudapp://agenda_bot/de' => true];
        public ?object $agenda = null;
        public function get(string $id) {
            $this->asked[] = $id;
            $server = $this;
            return match ($id) {
                \OCA\Talk\Service\BotService::class => new class($server) { public function __construct(private $s) {} public function getBotsForToken(string $token, ?int $feature): array { return array_map(fn ($url, $on) => new class($url, $on) { public function __construct(private $url, private $on) {} public function isEnabled() { return $this->on; } public function getBotServer() { return $this; } public function getUrl() { return $this->url; } public function getName() { return 'Agenda'; } }, array_keys($this->s->bots), $this->s->bots); } },
                \OCA\Talk\Manager::class => new class($server) { public function __construct(private $s) {} public function getRoomByToken(string $t) { return $this; } public function getActiveSince() { return $this->s->began === null ? null : new \DateTime('@' . $this->s->began); } },
                'OCA\\AgendaBot\\Service\\AgendaService' => $this->agenda ?? throw new \RuntimeException('Class does not exist'),
            };
        }
        public function warning($m, array $c = []) { $this->log[] = $m; }
        public function debug($m, array $c = []) {}
        public function getDisplayName(string $uid): ?string { return ['anna' => 'Anna Berger', 'ben.wolf' => 'Ben Wolf'][$uid] ?? null; }
        public function getTime(): int { return NOW; }
    }
    /** As AgendaService::getAgendaItems() of the Agenda Bot 1.7.1 gives it */
    function item(int $id, string $title, array $more = []): array {
        return $more + ['id' => $id, 'position' => $id, 'title' => $title, 'duration' => 10, 'completed' => false, 'completed_at' => null, 'start_time' => null];
    }
    function show(Server $s, array $items = []): array {
        $s->agenda ??= new class($items) { public function __construct(private array $items) {} public function getAgendaItems(string $token): array { return $this->items; } };
        return (new \OCA\Scribe\Service\CallAgenda(new \OCA\Scribe\Service\TalkRooms($s, $s), $s, $s, $s, $s))->show('abc');
    }
    $nothing = ['isActive' => false, 'items' => []];

    echo "-- without the bot\n";
    $s = new Server(); $s->bots = [];
    check('not in this conversation', $nothing, show($s, [item(1, 'Budget')]));
    check('… and it is not even asked, although items may be there', false, in_array('OCA\\AgendaBot\\Service\\AgendaService', $s->asked, true));
    $s = new Server(); $s->bots = ['nextcloudapp://agenda_bot/de' => false, 'nextcloudapp://call_summary_bot/de' => true];
    check('switched off', $nothing, show($s, [item(1, 'Budget')]));
    $s = new Server();
    $rooms = new \OCA\Scribe\Service\CallAgenda(new \OCA\Scribe\Service\TalkRooms($s, $s), $s, $s, $s, $s);
    check('the app is gone, only Talk remembers the bot', $nothing, $rooms->show('abc'));
    check('… which stands in the log', 1, count($s->log));
    $s = new Server(); $s->agenda = new class { };
    check('another version without this method', $nothing, show($s));
    $s = new Server(); $s->agenda = new class { public function getAgendaItems(string $token): array { return [['id' => 1, 'name' => 'Budget']]; } };
    set_error_handler(fn ($n, $m) => throw new \ErrorException($m));
    check('… or with another result', $nothing, show($s));
    restore_error_handler();

    echo "\n-- the agenda\n";
    check('nothing on it yet', ['isActive' => true, 'language' => 'de', 'items' => []], show(new Server()));
    $languageOf = function (array $bots): ?string { $s = new Server(); $s->bots = $bots; return show($s)['language'] ?? null; };
    $url = 'nextcloudapp://agenda_bot/';
    check('the language of the bot somebody has chosen, by its address', ['en', 'de', 'de_DE', 'it'], array_map(fn ($l) => $languageOf([$url . $l => true]), ['en', 'de', 'de_DE', 'it']));
    check('of two, always the same one, whatever Talk names first', ['de', 'de'], [$languageOf([$url . 'de_DE' => true, $url . 'de' => true]), $languageOf([$url . 'de' => true, $url . 'de_DE' => true])]);
    check('… but only one that is switched on', 'de_DE', $languageOf([$url . 'de' => false, $url . 'de_DE' => true]));
    $found = show(new Server(), [
        item(1, 'Budget', ['start_time' => NOW - 900, 'completed' => true, 'completed_at' => NOW - 300]),
        item(2, 'Hiring', ['start_time' => NOW - 300]), item(3, 'Party'),
    ])['items'];
    check('how long ago an item began and was finished', [[1, 'Budget', 900, 300, true, false], [2, 'Hiring', 300, null, false, false], [3, 'Party', null, null, false, false]],
        array_map(fn ($i) => [$i['number'], $i['title'], $i['startedAgo'], $i['doneAgo'], $i['isDone'], $i['isOver']], $found));
    $found = show(new Server(), [
        item(1, 'Last week', ['start_time' => NOW - 604800, 'completed' => true, 'completed_at' => NOW - 604000]),
        item(2, 'Opened again', ['start_time' => NOW - 604800]),
        item(3, 'Only finished', ['completed' => true, 'completed_at' => NOW - 60]),
    ])['items'];
    check('what was finished before this call is over', [true, false, false], array_column($found, 'isOver'));
    check('a start before this call does not count', [null, null, null], array_column($found, 'startedAgo'));
    $s = new Server(); $s->began = null;
    check('no call any more: nothing has a time', [null, true], (fn ($i) => [$i['startedAgo'], $i['isOver']])(show($s, [item(1, 'Budget', ['start_time' => NOW - 900, 'completed' => true, 'completed_at' => NOW - 300])])['items'][0]));

    $planned = fn (mixed $minutes): mixed => show(new Server(), [item(1, 'Budget', ['duration' => $minutes])])['items'][0]['planned'];
    check('planned minutes', [10, 1, 600], array_map($planned, [10, 1, 600]));
    check('… none that make no sense', [null, null, null, null, null, null], array_map($planned, [null, 0, -5, 601, '10 min', 7.5]));
    $without = item(1, 'Budget'); unset($without['duration']);
    check('… and none from a bot that does not tell them', [null, 'Budget'], (fn ($i) => [$i['planned'], $i['title']])(show(new Server(), [$without])['items'][0]));

    echo "\n-- titles\n";
    $title = fn (string $text): string => show(new Server(), [item(1, $text)])['items'][0]['title'];
    foreach ([
        'Report by @anna' => 'Report by Anna Berger', '@ben.wolf: budget' => 'Ben Wolf: budget', 'With @"user/anna", then lunch' => 'With Anna Berger, then lunch',
        '@"guest/123abc" tells' => '@"guest/123abc" tells', 'Mail to office@anna' => 'Mail to office@anna', '@nobody' => '@nobody',
        "Two\nlines\t here" => 'Two lines here', 'Budget (00:01:00 - 00:02:00)' => 'Budget', 'Jänner & <b>März</b>' => 'Jänner & <b>März</b>',
    ] as $before => $after) check(json_encode($before, JSON_UNESCAPED_UNICODE), $after, $title($before));
    $isRange = '/\(\d\d:\d\d:\d\d - \d\d:\d\d:\d\d\)/';
    foreach (["(00:10:00  - 00:20:00)", "(00:10:00\t-\t00:20:00)", "(00:10:00\u{a0}-\u{202f}00:20:00)", "(00:10:00 \u{2013} 00:20:00)", "(00:10:00\u{2009}\u{2212}\u{200b}00:20:00)", "( 00:10:00-00:20:00 )", '(00:10:00(00:10:00 - 00:20:00) - 00:20:00)', "(00:10:00\n- (00:01:00 - 00:02:00)00:20:00)"] as $range) {
        $found = $title("Budget $range, Anna");
        check('no range of times: ' . json_encode($range), [false, true], [(bool)preg_match($isRange, preg_replace('/[\s\p{Z}]+/u', ' ', $found)), str_starts_with($found, 'Budget')]);
    }
    check('nothing is left of a title', '…', $title('(00:10:00 - 00:20:00)'));
    check('other brackets and times stay', 'Pause (10:15 Uhr), Teil 2 (von 3) – kurz', $title('Pause (10:15 Uhr), Teil 2 (von 3) – kurz'));
    check('very long', 200, mb_strlen($title(str_repeat('ä', 5000))));
    check('no more than a hundred', 100, count(show(new Server(), array_map(fn ($i) => item($i, "Punkt $i"), range(1, 150)))['items']));

    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}

<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCA\Talk\Exceptions\ParticipantNotFoundException;
use OCA\Talk\Exceptions\RoomNotFoundException;
use OCA\Talk\Manager;
use OCA\Talk\Model\Attendee;
use OCA\Talk\Service\BotService;
use OCA\Talk\Service\ParticipantService;
use OCA\Talk\Webinary;
use Psr\Container\ContainerInterface;
use Psr\Log\LoggerInterface;

/**
 * What Scribe needs to know about conversations. The only place in PHP that uses classes
 * of Talk. They are no promised interface: if anything is different, nobody has a role
 * and there is no bot.
 */
class TalkRooms {
    public const MODERATOR = 'moderator';
    public const MEMBER = 'member';

    /** Its name is translated, its address is not */
    private const SUMMARY_BOT = 'nextcloudapp://call_summary_bot/';

    public function __construct(
        private ContainerInterface $container,
        private LoggerInterface $logger,
    ) {}

    /** @return self::MODERATOR|self::MEMBER|null null for everybody who is not in the conversation */
    public function roleOf(string $token, string $userId): ?string {
        try {
            $room = $this->container->get(Manager::class)->getRoomForUserByToken($token, $userId);
            $participant = $this->container->get(ParticipantService::class)->getParticipant($room, $userId, false);
            if ($participant->hasModeratorPermissions(false)) {
                return self::MODERATOR;
            }
            // Whoever waits in the lobby is not there yet
            $isWaiting = $room->getLobbyState() !== Webinary::LOBBY_NONE
                && !($participant->getPermissions() & Attendee::PERMISSIONS_LOBBY_IGNORE);
            return $isWaiting ? null : self::MEMBER;
        } catch (RoomNotFoundException|ParticipantNotFoundException) {
            return null;
        } catch (\Throwable $e) {
            $this->logger->warning('[Scribe] Talk does not tell who is in a conversation: ' . Failure::describe($e));
            return null;
        }
    }

    /** The name of the conversation as this user sees it; null for everybody who is not in it */
    public function nameOf(string $token, string $userId): ?string {
        if ($this->roleOf($token, $userId) === null) {
            return null;
        }
        try {
            return $this->container->get(Manager::class)->getRoomForUserByToken($token, $userId)->getDisplayName($userId);
        } catch (\Throwable $e) {
            $this->logger->warning('[Scribe] Talk does not tell the name of a conversation: ' . Failure::describe($e));
            return null;
        }
    }

    /** The name of the Call Summary Bot if it listens in this conversation */
    public function findSummaryBot(string $token): ?string {
        return $this->findBot($token, self::SUMMARY_BOT);
    }

    /**
     * @param string $address how the address of the bot begins
     * @return string|null its name if it listens in this conversation
     */
    public function findBot(string $token, string $address): ?string {
        try {
            foreach ($this->container->get(BotService::class)->getBotsForToken($token, null) as $bot) {
                if ($bot->isEnabled() && str_starts_with($bot->getBotServer()->getUrl(), $address)) {
                    return $bot->getBotServer()->getName();
                }
            }
        } catch (\Throwable $e) {
            $this->logger->debug('[Scribe] Could not look for a bot: ' . Failure::describe($e));
        }
        return null;
    }

    /**
     * @param string $address how the address of the bot begins
     * @return string|null the rest of it if one listens in this conversation. Of several always the same one: Talk promises no order.
     */
    public function findBotAddress(string $token, string $address): ?string {
        $found = [];
        try {
            foreach ($this->container->get(BotService::class)->getBotsForToken($token, null) as $bot) {
                if ($bot->isEnabled() && str_starts_with($bot->getBotServer()->getUrl(), $address)) {
                    $found[] = substr($bot->getBotServer()->getUrl(), strlen($address));
                }
            }
        } catch (\Throwable $e) {
            $this->logger->debug('[Scribe] Could not look for a bot: ' . Failure::describe($e));
        }
        sort($found, SORT_STRING);
        return $found[0] ?? null;
    }

    /** Since when a call is running there, null if there is none */
    public function callStarted(string $token): ?int {
        try {
            return $this->container->get(Manager::class)->getRoomByToken($token)->getActiveSince()?->getTimestamp();
        } catch (\Throwable $e) {
            $this->logger->debug('[Scribe] Talk does not tell since when a call is running: ' . Failure::describe($e));
            return null;
        }
    }
}

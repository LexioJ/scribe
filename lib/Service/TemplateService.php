<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use InvalidArgumentException;
use OCA\Scribe\AppInfo\Application;
use OCP\Files\IAppData;
use OCP\Files\NotFoundException;
use OCP\Files\SimpleFS\ISimpleFolder;
use OCP\L10N\IFactory;

/**
 * Word templates for minutes. Admins manage them, everyone uses them.
 *
 * As long as there is none, the examples that come with Scribe are offered.
 */
class TemplateService {
    /** Names by ID and language. An own template cannot have such an ID: it ends with .docx */
    private const EXAMPLES = [
        'meeting' => ['en' => 'Meeting minutes', 'de' => 'Besprechungsprotokoll'],
        'short' => ['en' => 'Short minutes', 'de' => 'Kurzprotokoll'],
        'note' => ['en' => 'Conversation note', 'de' => 'Gesprächsnotiz'],
    ];
    private const FOLDER = 'templates';
    private const MAX_BYTES = 10_000_000;

    public function __construct(
        private IAppData $appData,
        private WordTemplate $wordTemplate,
        private IFactory $l10nFactory,
    ) {}

    /** @return list<array{id: string, name: string, isExample: bool, placeholders: list<array{name: string, instruction: string}>}> */
    public function list(): array {
        $templates = [];
        foreach ($this->folder()->getDirectoryListing() as $file) {
            $templates[] = $this->describe($file->getName(), $file->getContent());
        }
        usort($templates, static fn (array $a, array $b): int => strnatcasecmp($a['name'], $b['name']));
        return $templates ?: array_map(fn (string $id): array => $this->describe($id, $this->content($id)), array_keys(self::EXAMPLES));
    }

    /**
     * Add a template; one with the same name is replaced.
     *
     * @throws InvalidArgumentException If the file cannot be used
     */
    public function add(string $fileName, string $content): void {
        $name = basename(str_replace('\\', '/', $fileName));
        if (!preg_match('/^[^.\x00-\x1f][^\x00-\x1f]{0,150}\.docx$/iu', $name)) {
            throw new InvalidArgumentException('Only .docx files can be used');
        }
        if (strlen($content) > self::MAX_BYTES) {
            throw new InvalidArgumentException('The document is too large');
        }
        if ($this->wordTemplate->placeholders($content) === []) {
            throw new InvalidArgumentException('The document has no placeholders');
        }
        $folder = $this->folder();
        if ($folder->fileExists($name)) {
            $folder->getFile($name)->putContent($content);
        } else {
            $folder->newFile($name, $content);
        }
    }

    /** @throws NotFoundException */
    public function delete(string $id): void {
        $this->folder()->getFile($id)->delete();
    }

    /** @throws NotFoundException */
    public function content(string $id): string {
        return isset(self::EXAMPLES[$id])
            ? (string)file_get_contents(__DIR__ . '/../../resources/templates/' . $this->language() . '/' . $id . '.docx')
            : $this->folder()->getFile($id)->getContent();
    }

    /** File name for a download */
    public function fileName(string $id): string {
        return isset(self::EXAMPLES[$id]) ? self::EXAMPLES[$id][$this->language()] . '.docx' : $id;
    }

    /**
     * @param array<string, string> $values
     * @throws NotFoundException
     */
    public function fill(string $id, #[\SensitiveParameter] array $values): string {
        return $this->wordTemplate->fill($this->content($id), $values);
    }

    private function describe(string $id, string $content): array {
        return [
            'id' => $id,
            'name' => preg_replace('/\.docx$/i', '', $this->fileName($id)),
            'isExample' => isset(self::EXAMPLES[$id]),
            'placeholders' => $this->wordTemplate->placeholders($content),
        ];
    }

    /** Examples exist in English and German; everyone else gets the English ones */
    private function language(): string {
        return str_starts_with($this->l10nFactory->get(Application::APP_ID)->getLanguageCode(), 'de') ? 'de' : 'en';
    }

    private function folder(): ISimpleFolder {
        try {
            return $this->appData->getFolder(self::FOLDER);
        } catch (NotFoundException) {
            return $this->appData->newFolder(self::FOLDER);
        }
    }
}

<?php
// This file is part of Scaffold - https://scaffold.ac/
//
// Scaffold is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// Scaffold is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with Moodle.  If not, see <https://www.gnu.org/licenses/>.

namespace mod_scaffold\local;

defined('MOODLE_INTERNAL') || die();

require_once(__DIR__ . '/artifact_identity.php');

/**
 * Manages learner activity snapshots.
 *
 * Validates, reads, and writes authorised learner activity records.
 *
 * @package    mod_scaffold
 * @copyright  2026 Rizvan Ali
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
final class learner_activity_service {
    /**
     * RECORD MAX BYTES.
     */
    private const RECORD_MAX_BYTES = 262144;

    /** @var learner_activity_repository Persistence repository. */
    private learner_activity_repository $repository;

    /**
     * Creates a new learner activity service instance.
     *
     * @param learner_activity_repository|null $repository Persistence repository.
     */
    public function __construct(?learner_activity_repository $repository = null) {
        $this->repository = $repository ?? new learner_activity_repository();
    }

    /**
     * Loads the requested persisted state.
     *
     * @param activity_scope $scope Scope.
     * @return array
     */
    public function load(activity_scope $scope): array {
        $this->require_view_scope($scope);
        $artifactid = artifact_identity::for_course_module((int) $scope->cm->id);
        return $this->repository->load_active(
            (int) $scope->instance->id,
            $scope->actorid,
            $artifactid,
            self::activity_map($scope->instance),
        );
    }

    /**
     * Validates and saves the supplied state.
     *
     * @param activity_scope $scope Scope.
     * @param string $artifactid Scaffold artifact ID.
     * @param string $blockid Learner activity block ID.
     * @param string $recordjson Recordjson.
     * @return array
     */
    public function save(
        activity_scope $scope,
        string $artifactid,
        string $blockid,
        string $recordjson,
    ): array {
        $this->require_view_scope($scope);
        $this->require_artifact_id((int) $scope->cm->id, $artifactid);
        return $this->save_record(
            $scope->instance,
            $scope->actorid,
            $artifactid,
            $blockid,
            $recordjson,
        );
    }

    /**
     * Requires artifact.
     *
     * @param activity_scope $scope Scope.
     * @param string $artifactid Scaffold artifact ID.
     */
    public function require_artifact(activity_scope $scope, string $artifactid): void {
        $this->require_view_scope($scope);
        $this->require_artifact_id((int) $scope->cm->id, $artifactid);
    }

    /**
     * Returns activity map.
     *
     * @param \stdClass $scaffold Scaffold.
     * @return array
     */
    public static function activity_map(\stdClass $scaffold): array {
        $publishedcontent = content_service::read_published_learner_content(
            (string) ($scaffold->learnercontentjson ?? 'null'),
        );
        if ($publishedcontent === null) {
            return [];
        }
        $content = json_decode(json_encode($publishedcontent, JSON_THROW_ON_ERROR), false, 512, JSON_THROW_ON_ERROR);

        return self::extract_activity_map($content);
    }

    /**
     * Saves record.
     *
     * @param \stdClass $scaffold Scaffold.
     * @param int $userid User ID.
     * @param string $artifactid Scaffold artifact ID.
     * @param string $blockid Learner activity block ID.
     * @param string $recordjson Recordjson.
     * @return array
     */
    private function save_record(
        \stdClass $scaffold,
        int $userid,
        string $artifactid,
        string $blockid,
        string $recordjson,
    ): array {
        if (trim($blockid) === '') {
            throw new \invalid_parameter_exception('Learner activity blockId must be non-blank');
        }
        if (strlen($recordjson) > self::RECORD_MAX_BYTES) {
            throw new \invalid_parameter_exception('recordjson is too large to save');
        }

        $record = self::decode_save_record($recordjson);
        if (!learner_activity_validator::is_installed_kind($record['activityKind'])) {
            throw new \invalid_parameter_exception('Learner activity kind is not supported');
        }
        $authorizedactivities = self::activity_map($scaffold);
        if (!array_key_exists($blockid, $authorizedactivities)) {
            throw new \invalid_parameter_exception('Learner activity blockId is not authorized for this activity');
        }
        if ($record['activityKind'] !== $authorizedactivities[$blockid]) {
            throw new \invalid_parameter_exception('Learner activity kind does not match the authorized activity');
        }
        learner_activity_validator::validate_record_for_kind(
            $record + ['updatedAt' => null],
            'learnerActivityRecord',
        );

        return $this->repository->save_record(
            (int) $scaffold->id,
            $userid,
            $artifactid,
            $blockid,
            $record,
            $authorizedactivities,
        );
    }

    /**
     * Requires view scope.
     *
     * @param activity_scope $scope Scope.
     */
    private function require_view_scope(activity_scope $scope): void {
        if ($scope->capability !== 'mod/scaffold:view') {
            throw new \invalid_parameter_exception('Learner activity requires a view-authorized activity scope');
        }
    }

    /**
     * Requires artifact ID.
     *
     * @param int $cmid Course module ID.
     * @param string $artifactid Scaffold artifact ID.
     */
    private function require_artifact_id(int $cmid, string $artifactid): void {
        if ($artifactid !== artifact_identity::for_course_module($cmid)) {
            throw new \invalid_parameter_exception('artifactId does not match activity');
        }
    }

    /**
     * Decodes save record.
     *
     * @param string $raw Raw.
     * @return array
     */
    private static function decode_save_record(string $raw): array {
        try {
            $value = json_decode($raw, false, 512, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new \invalid_parameter_exception('recordjson must contain valid JSON');
        }
        if (!($value instanceof \stdClass)) {
            throw new \invalid_parameter_exception('recordjson must be a JSON object');
        }
        if (
            count(get_object_vars($value)) !== 3
            || !property_exists($value, 'activityKind')
            || !property_exists($value, 'data')
            || !property_exists($value, 'completed')
        ) {
            throw new \invalid_parameter_exception('Learner activity save record has an invalid shape');
        }

        return [
            'activityKind' => $value->activityKind,
            'data' => $value->data,
            'completed' => $value->completed,
        ];
    }

    /**
     * Extracts authorized learner activity blockId => activityKind from decoded learner content.
     *
     * @param mixed $content Decoded published learner content.
     * @return array<string, string>
     */
    public static function extract_activity_map(mixed $content): array {
        $activities = [];
        $nodetypes = learner_activity_validator::installed_node_types();
        self::collect_activity_map($content, $activities, $nodetypes);
        return $activities;
    }

    /**
     * Collects activity map.
     *
     * @param mixed $value Value.
     * @param array $activities Activities.
     * @param array|null $nodetypes Installed nodeType => activityKind map.
     */
    private static function collect_activity_map(mixed $value, array &$activities, ?array $nodetypes = null): void {
        $nodetypes ??= learner_activity_validator::installed_node_types();
        if (is_array($value)) {
            foreach ($value as $child) {
                self::collect_activity_map($child, $activities, $nodetypes);
            }
            return;
        }
        if (!($value instanceof \stdClass)) {
            return;
        }

        $node = get_object_vars($value);
        $type = $node['type'] ?? null;
        if (is_string($type) && array_key_exists($type, $nodetypes)) {
            $activitykind = $nodetypes[$type];
            $attrs = $node['attrs'] ?? null;
            $blockid = $attrs instanceof \stdClass ? ($attrs->id ?? null) : null;
            if (!is_string($blockid) || trim($blockid) === '') {
                throw new \invalid_parameter_exception('Stored learner activity blockId must be non-blank');
            }
            if (isset($activities[$blockid]) && $activities[$blockid] !== $activitykind) {
                throw new \invalid_parameter_exception('Stored learner activity blockId has conflicting activity kinds');
            }
            $activities[$blockid] = $activitykind;
        }

        if (array_key_exists('content', $node)) {
            self::collect_activity_map($node['content'], $activities, $nodetypes);
        }
    }
}

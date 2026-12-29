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


/**
 * Validates learner activity records.
 *
 * Enforces the canonical snapshot and block record contracts.
 *
 * @package    mod_scaffold
 * @copyright  2026 Rizvan Ali
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class learner_activity_validator {
    /** @var ?json_schema_validator Shared schema validator. */
    private static ?json_schema_validator $validator = null;

    /**
     * Returns the shared learner activity schema validator.
     *
     * @return json_schema_validator
     */
    private static function validator(): json_schema_validator {
        self::$validator ??= new json_schema_validator(
            dirname(__DIR__, 2) . '/schemas/learner-activity.schema.json',
        );
        return self::$validator;
    }

    /**
     * Returns the installed learner activity contract metadata from the packaged schema.
     *
     * @return array<string, array{nodeType: string, dataDefinition: string, recordDefinition: string}>
     */
    public static function installed_activities(): array {
        $installed = self::validator()->installed_learner_activities();
        if ($installed === []) {
            throw new \invalid_parameter_exception('Packaged learner activity schema is missing installed activity metadata');
        }
        return $installed;
    }

    /**
     * Returns a map from published ProseMirror nodeType to installed activityKind.
     *
     * @return array<string, string>
     */
    public static function installed_node_types(): array {
        $nodetypes = [];
        foreach (self::installed_activities() as $kind => $descriptor) {
            $nodetypes[$descriptor['nodeType']] = $kind;
        }
        return $nodetypes;
    }

    /**
     * Checks whether the supplied kind is an installed learner activity kind.
     *
     * @param mixed $kind Candidate activity kind.
     * @return bool
     */
    public static function is_installed_kind(mixed $kind): bool {
        return is_string($kind) && array_key_exists($kind, self::installed_activities());
    }

    /**
     * Returns the concrete record schema definition name for an installed activity kind.
     *
     * @param mixed $kind Candidate activity kind.
     * @return string
     */
    public static function record_definition_for_kind(mixed $kind): string {
        $installed = self::installed_activities();
        if (!is_string($kind) || !array_key_exists($kind, $installed)) {
            throw new \invalid_parameter_exception('Learner activity kind is not supported');
        }
        return $installed[$kind]['recordDefinition'];
    }

    /**
     * Validates a learner activity record against its installed kind definition.
     *
     * @param mixed $record Candidate learner activity record.
     * @param string $path Validation path.
     */
    public static function validate_record_for_kind(
        mixed $record,
        string $path = 'learnerActivityRecord',
    ): void {
        $kind = null;
        if (is_array($record) && array_key_exists('activityKind', $record)) {
            $kind = $record['activityKind'];
        } else if ($record instanceof \stdClass && property_exists($record, 'activityKind')) {
            $kind = $record->activityKind;
        }
        self::validate_definition(self::record_definition_for_kind($kind), $record, $path);
    }

    /**
     * Validates definition.
     *
     * @param string $definition Definition.
     * @param mixed $value Value.
     * @param string $path Path.
     */
    public static function validate_definition(string $definition, mixed $value, string $path = '$'): void {
        self::validator()->validate_definition($definition, $value, $path);
    }
}

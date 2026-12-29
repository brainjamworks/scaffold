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
 * Validates plugin JSON against packaged schemas.
 *
 * Resolves schema references and returns actionable validation failures.
 *
 * @package    mod_scaffold
 * @copyright  2026 Rizvan Ali
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class json_schema_validator {
    /** Bundle declaration for required semantic extensions. */
    private const SEMANTIC_MANIFEST_KEYWORD = 'x-scaffold-semantics';
    /** Required extension marker for full canonical Score validation. */
    private const SCORE_SEMANTIC_KEYWORD = 'x-scaffold-semantic';
    /** Bundle declaration for installed learner activity contracts. */
    private const LEARNER_ACTIVITIES_METADATA_KEYWORD = 'x-scaffold-learner-activities';
    /** Supported canonical Score semantic version. */
    private const SCORE_SEMANTIC_VERSION = 'score-v1';
    /** Supported spatial-placement graph semantic version. */
    private const SPATIAL_PLACEMENT_SEMANTIC_VERSION = 'spatial-placement-v1';
    /** Smallest integer represented exactly by every supported JSON number runtime. */
    private const MIN_SAFE_INTEGER = -9007199254740991;
    /** Largest integer represented exactly by every supported JSON number runtime. */
    private const MAX_SAFE_INTEGER = 9007199254740991;

    /**
     * SUPPORTED KEYWORDS.
     */
    private const SUPPORTED_KEYWORDS = [
        '$comment',
        '$id',
        '$ref',
        '$schema',
        'additionalProperties',
        'allOf',
        'anyOf',
        'const',
        'default',
        'definitions',
        'enum',
        'exclusiveMaximum',
        'exclusiveMinimum',
        'format',
        'items',
        'maxItems',
        'maxLength',
        'maxProperties',
        'maximum',
        'minItems',
        'minLength',
        'minimum',
        'oneOf',
        'pattern',
        'properties',
        'propertyNames',
        'required',
        'title',
        'type',
        'uniqueItems',
        'x-scaffold-learner-activities',
        'x-scaffold-semantic',
        'x-scaffold-semantics',
    ];

    /** @var ?self Shared plugin schema validator. */
    private static ?self $pluginvalidator = null;

    /** @var \stdClass Loaded JSON schema. */
    private \stdClass $schema;

    /** @var array<string, true> Bundle-declared semantic versions. */
    private array $declaredsemantics = [];

    /** @var array<string, true> Semantic versions observed on schema nodes. */
    private array $observedsemantics = [];

    /**
     * Creates a new json schema validator instance.
     *
     * @param string|null $schemafilepath Schemafilepath.
     */
    public function __construct(?string $schemafilepath = null) {
        $schemafilepath ??= dirname(__DIR__, 2) . '/schemas/assessment.schema.json';
        $raw = @file_get_contents($schemafilepath);
        if ($raw === false) {
            throw new \invalid_parameter_exception('JSON schema resource is missing');
        }

        try {
            $schema = json_decode($raw, false, 512, JSON_THROW_ON_ERROR);
        } catch (\JsonException $exception) {
            throw new \invalid_parameter_exception('JSON schema resource is invalid JSON');
        }

        if (!($schema instanceof \stdClass)) {
            throw new \invalid_parameter_exception('JSON schema resource must be a JSON object');
        }

        $this->schema = $schema;
        $this->declaredsemantics = $this->read_semantic_manifest();
        $this->audit_learner_activities_metadata();
        $this->audit_schema($schema, '#');
        foreach ($this->declaredsemantics as $semantic => $_unused) {
            if (!isset($this->observedsemantics[$semantic])) {
                throw new \invalid_parameter_exception(
                    'Required JSON schema semantic marker is missing: ' . $semantic,
                );
            }
        }
    }

    /**
     * Validates plugin definition.
     *
     * @param string $definition Definition.
     * @param mixed $value Value.
     * @param string $path Path.
     */
    public static function validate_plugin_definition(
        string $definition,
        mixed $value,
        string $path = '$',
    ): void {
        self::$pluginvalidator ??= new self();
        self::$pluginvalidator->validate_definition($definition, $value, $path);
    }

    /**
     * Validates definition.
     *
     * @param string $definition Definition.
     * @param mixed $value Value.
     * @param string $path Path.
     */
    public function validate_definition(string $definition, mixed $value, string $path = '$'): void {
        $definitions = $this->schema->definitions ?? null;
        if (!($definitions instanceof \stdClass) || !property_exists($definitions, $definition)) {
            throw new \invalid_parameter_exception('Unknown JSON schema definition: ' . $definition);
        }

        $schema = $definitions->{$definition};
        if (!($schema instanceof \stdClass)) {
            throw new \invalid_parameter_exception('JSON schema definition is invalid: ' . $definition);
        }

        $this->validate_value($value, $schema, $path, 0);
    }

    /**
     * Returns audit schema.
     *
     * @param \stdClass $schema Loaded JSON schema.
     * @param string $path Path.
     */
    private function audit_schema(\stdClass $schema, string $path): void {
        foreach (get_object_vars($schema) as $keyword => $constraint) {
            if (!in_array($keyword, self::SUPPORTED_KEYWORDS, true)) {
                throw new \invalid_parameter_exception(
                    'Unsupported JSON schema keyword at ' . $path . ': ' . $keyword,
                );
            }

            if ($keyword === '$ref') {
                if (!is_string($constraint)) {
                    throw new \invalid_parameter_exception($path . '.$ref must be a string');
                }
                $this->resolve_reference($constraint);
                continue;
            }

            if ($keyword === 'definitions' || $keyword === 'properties') {
                if (!($constraint instanceof \stdClass)) {
                    throw new \invalid_parameter_exception($path . '.' . $keyword . ' must be an object');
                }
                foreach (get_object_vars($constraint) as $name => $childschema) {
                    if (!($childschema instanceof \stdClass)) {
                        throw new \invalid_parameter_exception($path . '.' . $keyword . '.' . $name . ' must be a schema');
                    }
                    $this->audit_schema($childschema, $path . '/' . $keyword . '/' . $name);
                }
                continue;
            }

            if ($keyword === 'anyOf' || $keyword === 'allOf' || $keyword === 'oneOf') {
                if (!is_array($constraint) || !array_is_list($constraint) || $constraint === []) {
                    throw new \invalid_parameter_exception($path . '.' . $keyword . ' must be a non-empty array');
                }
                foreach ($constraint as $index => $childschema) {
                    if (!($childschema instanceof \stdClass)) {
                        throw new \invalid_parameter_exception($path . '.' . $keyword . '[' . $index . '] must be a schema');
                    }
                    $this->audit_schema($childschema, $path . '/' . $keyword . '/' . $index);
                }
                continue;
            }

            if ($keyword === 'items' || $keyword === 'propertyNames') {
                if (!($constraint instanceof \stdClass)) {
                    throw new \invalid_parameter_exception($path . '.' . $keyword . ' must be a schema');
                }
                $this->audit_schema($constraint, $path . '/' . $keyword);
                continue;
            }

            if ($keyword === 'additionalProperties' && $constraint instanceof \stdClass) {
                $this->audit_schema($constraint, $path . '/additionalProperties');
                continue;
            }

            $this->audit_constraint($keyword, $constraint, $path);
        }
    }

    /**
     * Returns audit constraint.
     *
     * @param string $keyword Keyword.
     * @param mixed $constraint Constraint.
     * @param string $path Path.
     */
    private function audit_constraint(string $keyword, mixed $constraint, string $path): void {
        if (in_array($keyword, ['$comment', '$id', '$schema', 'title'], true) && !is_string($constraint)) {
            throw new \invalid_parameter_exception($path . '.' . $keyword . ' must be a string');
        }
        if ($keyword === 'additionalProperties' && !is_bool($constraint)) {
            throw new \invalid_parameter_exception($path . '.additionalProperties must be boolean or a schema');
        }
        if ($keyword === 'type') {
            $types = is_array($constraint) ? $constraint : [$constraint];
            $supportedtypes = ['array', 'boolean', 'integer', 'null', 'number', 'object', 'string'];
            if ($types === [] || !array_is_list($types)) {
                throw new \invalid_parameter_exception($path . '.type must name supported JSON types');
            }
            foreach ($types as $type) {
                if (!is_string($type) || !in_array($type, $supportedtypes, true)) {
                    throw new \invalid_parameter_exception($path . '.type contains an unsupported JSON type');
                }
            }
        }
        if (($keyword === 'enum' || $keyword === 'required') && (!is_array($constraint) || !array_is_list($constraint))) {
            throw new \invalid_parameter_exception($path . '.' . $keyword . ' must be an array');
        }
        if ($keyword === 'required') {
            foreach ($constraint as $name) {
                if (!is_string($name)) {
                    throw new \invalid_parameter_exception($path . '.required entries must be strings');
                }
            }
        }
        if (
            in_array($keyword, ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'], true)
            && !$this->is_json_number($constraint)
        ) {
            throw new \invalid_parameter_exception($path . '.' . $keyword . ' must be a finite number');
        }
        if (
            in_array($keyword, ['minItems', 'maxItems', 'minLength', 'maxLength', 'maxProperties'], true)
            && (!is_int($constraint) || $constraint < 0)
        ) {
            throw new \invalid_parameter_exception($path . '.' . $keyword . ' must be a non-negative integer');
        }
        if ($keyword === 'uniqueItems' && !is_bool($constraint)) {
            throw new \invalid_parameter_exception($path . '.uniqueItems must be a boolean');
        }
        if ($keyword === 'pattern') {
            if (!is_string($constraint) || @preg_match($this->pattern_expression($constraint), '') === false) {
                throw new \invalid_parameter_exception($path . '.pattern must be a valid regular expression');
            }
        }
        if ($keyword === 'format' && $constraint !== 'date-time') {
            throw new \invalid_parameter_exception($path . '.format is not supported');
        }
        if ($keyword === self::SEMANTIC_MANIFEST_KEYWORD && $path !== '#') {
            throw new \invalid_parameter_exception('JSON schema semantic manifest must be declared at the bundle root');
        }
        if ($keyword === self::LEARNER_ACTIVITIES_METADATA_KEYWORD && $path !== '#') {
            throw new \invalid_parameter_exception('JSON schema learner activity metadata must be declared at the bundle root');
        }
        if ($keyword === self::SCORE_SEMANTIC_KEYWORD) {
            if ($path === '#') {
                throw new \invalid_parameter_exception(
                    'JSON schema semantic markers must be declared on an applicable child schema',
                );
            }
            if (
                !is_string($constraint)
                || !in_array(
                    $constraint,
                    [self::SCORE_SEMANTIC_VERSION, self::SPATIAL_PLACEMENT_SEMANTIC_VERSION],
                    true,
                )
            ) {
                throw new \invalid_parameter_exception($path . ' declares an unsupported JSON schema semantic');
            }
            if (!isset($this->declaredsemantics[$constraint])) {
                throw new \invalid_parameter_exception($path . ' declares an undeclared JSON schema semantic');
            }
            $this->observedsemantics[$constraint] = true;
        }
    }

    /**
     * Validates value.
     *
     * @param mixed $value Value.
     * @param \stdClass $schema Loaded JSON schema.
     * @param string $path Path.
     * @param int $depth Depth.
     */
    private function validate_value(mixed $value, \stdClass $schema, string $path, int $depth): void {
        if ($depth > 512) {
            throw new \invalid_parameter_exception($path . ' exceeds schema validation depth');
        }

        if (property_exists($schema, '$ref')) {
            $this->validate_value($value, $this->resolve_reference($schema->{'$ref'}), $path, $depth + 1);
            if (property_exists($schema, self::SCORE_SEMANTIC_KEYWORD)) {
                $this->validate_semantic($schema->{self::SCORE_SEMANTIC_KEYWORD}, $value, $path);
            }
            return;
        }

        if (property_exists($schema, 'allOf')) {
            foreach ($schema->allOf as $childschema) {
                $this->validate_value($value, $childschema, $path, $depth + 1);
            }
        }

        if (property_exists($schema, 'anyOf')) {
            $matched = false;
            foreach ($schema->anyOf as $childschema) {
                try {
                    $this->validate_value($value, $childschema, $path, $depth + 1);
                    $matched = true;
                    break;
                } catch (\invalid_parameter_exception) {
                    // A later anyOf branch may still validate the value.
                    continue;
                }
            }
            if (!$matched) {
                throw new \invalid_parameter_exception($path . ' does not match any allowed schema');
            }
        }

        if (property_exists($schema, 'oneOf')) {
            $matches = 0;
            foreach ($schema->oneOf as $childschema) {
                try {
                    $this->validate_value($value, $childschema, $path, $depth + 1);
                    $matches++;
                } catch (\invalid_parameter_exception) {
                    // Exactly one later branch may still validate the value.
                    continue;
                }
            }
            if ($matches !== 1) {
                throw new \invalid_parameter_exception($path . ' must match exactly one allowed schema');
            }
        }

        if (property_exists($schema, 'type')) {
            $types = is_array($schema->type) ? $schema->type : [$schema->type];
            $matched = false;
            foreach ($types as $type) {
                if ($this->matches_type($value, $type)) {
                    $matched = true;
                    break;
                }
            }
            if (!$matched) {
                throw new \invalid_parameter_exception($path . ' has the wrong JSON type');
            }
        }

        if (property_exists($schema, 'const') && !$this->json_values_equal($value, $schema->const)) {
            throw new \invalid_parameter_exception($path . ' does not match the required constant');
        }

        if (property_exists($schema, 'enum')) {
            $matched = false;
            foreach ($schema->enum as $allowed) {
                if ($this->json_values_equal($value, $allowed)) {
                    $matched = true;
                    break;
                }
            }
            if (!$matched) {
                throw new \invalid_parameter_exception($path . ' is not an allowed value');
            }
        }

        $properties = $this->object_properties($value);
        if ($properties !== null) {
            $this->validate_object($properties, $schema, $path, $depth);
        }
        if (is_array($value) && array_is_list($value)) {
            $this->validate_array($value, $schema, $path, $depth);
        }
        if ($this->is_json_number($value)) {
            $this->validate_number($value, $schema, $path);
        }
        if (is_string($value)) {
            $this->validate_string($value, $schema, $path);
        }
        if (property_exists($schema, self::SCORE_SEMANTIC_KEYWORD)) {
            $this->validate_semantic($schema->{self::SCORE_SEMANTIC_KEYWORD}, $value, $path);
        }
    }

    /**
     * Validates object.
     *
     * @param array $properties Properties.
     * @param \stdClass $schema Loaded JSON schema.
     * @param string $path Path.
     * @param int $depth Depth.
     */
    private function validate_object(array $properties, \stdClass $schema, string $path, int $depth): void {
        if (property_exists($schema, 'maxProperties') && count($properties) > $schema->maxProperties) {
            throw new \invalid_parameter_exception($path . ' has too many properties');
        }
        $defined = property_exists($schema, 'properties') ? get_object_vars($schema->properties) : [];
        if (property_exists($schema, 'required')) {
            foreach ($schema->required as $name) {
                if (!array_key_exists($name, $properties)) {
                    throw new \invalid_parameter_exception($path . '.' . $name . ' is required');
                }
            }
        }

        foreach ($properties as $name => $child) {
            $name = (string) $name;
            if (property_exists($schema, 'propertyNames')) {
                $this->validate_value($name, $schema->propertyNames, $path . '.' . $name, $depth + 1);
            }
            if (array_key_exists($name, $defined)) {
                $this->validate_value($child, $defined[$name], $path . '.' . $name, $depth + 1);
                continue;
            }
            if (!property_exists($schema, 'additionalProperties') || $schema->additionalProperties === true) {
                continue;
            }
            if ($schema->additionalProperties === false) {
                throw new \invalid_parameter_exception($path . '.' . $name . ' is not allowed');
            }
            $this->validate_value($child, $schema->additionalProperties, $path . '.' . $name, $depth + 1);
        }
    }

    /**
     * Validates array.
     *
     * @param array $value Value.
     * @param \stdClass $schema Loaded JSON schema.
     * @param string $path Path.
     * @param int $depth Depth.
     */
    private function validate_array(array $value, \stdClass $schema, string $path, int $depth): void {
        if (property_exists($schema, 'minItems') && count($value) < $schema->minItems) {
            throw new \invalid_parameter_exception($path . ' has too few items');
        }
        if (property_exists($schema, 'maxItems') && count($value) > $schema->maxItems) {
            throw new \invalid_parameter_exception($path . ' has too many items');
        }
        if (($schema->uniqueItems ?? false) === true) {
            foreach ($value as $leftindex => $left) {
                for ($rightindex = $leftindex + 1; $rightindex < count($value); $rightindex++) {
                    if ($this->json_values_equal($left, $value[$rightindex])) {
                        throw new \invalid_parameter_exception($path . ' contains duplicate items');
                    }
                }
            }
        }
        if (property_exists($schema, 'items')) {
            foreach ($value as $index => $child) {
                $this->validate_value($child, $schema->items, $path . '[' . $index . ']', $depth + 1);
            }
        }
    }

    /**
     * Validates number.
     *
     * @param int|float $value Value.
     * @param \stdClass $schema Loaded JSON schema.
     * @param string $path Path.
     */
    private function validate_number(int|float $value, \stdClass $schema, string $path): void {
        if (property_exists($schema, 'minimum') && $value < $schema->minimum) {
            throw new \invalid_parameter_exception($path . ' is below the minimum');
        }
        if (property_exists($schema, 'maximum') && $value > $schema->maximum) {
            throw new \invalid_parameter_exception($path . ' is above the maximum');
        }
        if (property_exists($schema, 'exclusiveMinimum') && $value <= $schema->exclusiveMinimum) {
            throw new \invalid_parameter_exception($path . ' must be greater than the exclusive minimum');
        }
        if (property_exists($schema, 'exclusiveMaximum') && $value >= $schema->exclusiveMaximum) {
            throw new \invalid_parameter_exception($path . ' must be less than the exclusive maximum');
        }
    }

    /**
     * Validates string.
     *
     * @param string $value Value.
     * @param \stdClass $schema Loaded JSON schema.
     * @param string $path Path.
     */
    private function validate_string(string $value, \stdClass $schema, string $path): void {
        if (property_exists($schema, 'minLength') && self::utf8_length($value) < $schema->minLength) {
            throw new \invalid_parameter_exception($path . ' is shorter than minLength');
        }
        if (property_exists($schema, 'maxLength') && self::utf8_length($value) > $schema->maxLength) {
            throw new \invalid_parameter_exception($path . ' exceeds maxLength');
        }
        if (property_exists($schema, 'pattern') && preg_match($this->pattern_expression($schema->pattern), $value) !== 1) {
            throw new \invalid_parameter_exception($path . ' does not match the required pattern');
        }
        if (property_exists($schema, 'format') && !$this->is_rfc3339_datetime($value)) {
            throw new \invalid_parameter_exception($path . ' is not a valid date-time');
        }
    }

    /**
     * Returns Unicode code-point length for Draft-07 minLength/maxLength parity.
     *
     * @param string $value String value.
     * @return int
     */
    private static function utf8_length(string $value): int {
        if (function_exists('mb_strlen')) {
            return mb_strlen($value, 'UTF-8');
        }
        $count = @preg_match_all('/./us', $value);
        return is_int($count) ? $count : strlen($value);
    }

    /**
     * Validate a canonical assessment score.
     *
     * @param mixed $value Candidate score.
     * @param string $path Field path for validation errors.
     */
    private function validate_score_contract(mixed $value, string $path): void {
        $properties = $this->object_properties($value);
        if ($properties === null) {
            throw new \invalid_parameter_exception($path . ' must be a canonical Score');
        }
        $keys = array_keys($properties);
        sort($keys);
        if ($keys === ['scaled']) {
            return;
        }
        if (
            $keys !== ['max', 'min', 'raw', 'scaled']
            || !$this->is_safe_integer($properties['raw'])
            || !$this->is_safe_integer($properties['min'])
            || !$this->is_safe_integer($properties['max'])
        ) {
            throw new \invalid_parameter_exception($path . ' must be a canonical Score');
        }
        if ($properties['min'] >= $properties['max']) {
            throw new \invalid_parameter_exception($path . '.min must be less than max');
        }
        if ($properties['raw'] < $properties['min'] || $properties['raw'] > $properties['max']) {
            throw new \invalid_parameter_exception($path . '.raw must be within min and max');
        }
    }

    /**
     * Executes one audited semantic extension.
     *
     * @param string $semantic Semantic version.
     * @param mixed $value Value.
     * @param string $path Value path.
     */
    private function validate_semantic(string $semantic, mixed $value, string $path): void {
        if ($semantic === self::SCORE_SEMANTIC_VERSION) {
            $this->validate_score_contract($value, $path);
            return;
        }
        if ($semantic === self::SPATIAL_PLACEMENT_SEMANTIC_VERSION) {
            $this->validate_spatial_placement_contract($value, $path);
            return;
        }

        throw new \invalid_parameter_exception('Unsupported JSON schema semantic: ' . $semantic);
    }

    /**
     * Validates cross-record spatial-placement invariants omitted by Draft-07.
     *
     * @param mixed $value Value.
     * @param string $path Value path.
     */
    private function validate_spatial_placement_contract(mixed $value, string $path): void {
        $properties = $this->object_properties($value);
        if ($properties === null) {
            throw new \invalid_parameter_exception($path . ' must be a spatial-placement contract');
        }

        if (array_key_exists('interaction', $properties)) {
            $interaction = $this->object_properties($properties['interaction']);
            $assessment = $this->object_properties($properties['assessment']);
            $markerids = array_map(
                fn($marker) => $this->object_properties($marker)['id'],
                $interaction['markers'],
            );
            $answerids = array_map(
                fn($placement) => $this->object_properties($placement)['markerId'],
                $assessment['correctPlacements'],
            );
            if (count($markerids) !== count(array_unique($markerids))) {
                throw new \invalid_parameter_exception($path . '.interaction.markers must use unique marker ids');
            }
            if (count($answerids) !== count(array_unique($answerids))) {
                throw new \invalid_parameter_exception(
                    $path . '.assessment.correctPlacements must use unique marker ids',
                );
            }
            $sortedmarkerids = $markerids;
            $sortedanswerids = $answerids;
            sort($sortedmarkerids);
            sort($sortedanswerids);
            if ($sortedmarkerids !== $sortedanswerids) {
                throw new \invalid_parameter_exception(
                    $path . ' assessment must cover every current marker exactly once',
                );
            }
            if ($markerids !== [] && $assessment['imageAspectRatio'] === null) {
                throw new \invalid_parameter_exception(
                    $path . '.assessment.imageAspectRatio is required for current markers',
                );
            }
            $feedback = $this->object_properties($assessment['feedbackByMarkerId'] ?? new \stdClass()) ?? [];
            foreach (array_keys($feedback) as $markerid) {
                if (!in_array($markerid, $markerids, true)) {
                    throw new \invalid_parameter_exception(
                        $path . '.assessment.feedbackByMarkerId references an unknown marker',
                    );
                }
            }
            return;
        }

        if (array_key_exists('correctPlacements', $properties)) {
            $markerids = array_map(
                fn($placement) => $this->object_properties($placement)['markerId'],
                $properties['correctPlacements'],
            );
            if (count($markerids) !== count(array_unique($markerids))) {
                throw new \invalid_parameter_exception($path . '.correctPlacements must use unique marker ids');
            }
            if ($markerids !== [] && $properties['imageAspectRatio'] === null) {
                throw new \invalid_parameter_exception(
                    $path . '.imageAspectRatio is required for correct placements',
                );
            }
            return;
        }

        if (array_key_exists('placements', $properties)) {
            $markerids = array_map(
                fn($placement) => $this->object_properties($placement)['markerId'],
                $properties['placements'],
            );
            if (count($markerids) !== count(array_unique($markerids))) {
                throw new \invalid_parameter_exception($path . '.placements must use unique marker ids');
            }
            return;
        }

        throw new \invalid_parameter_exception($path . ' must be a spatial-placement contract');
    }

    /**
     * Returns audited installed learner activity metadata from the bundle root.
     *
     * @return array<string, array{nodeType: string, dataDefinition: string, recordDefinition: string}>
     */
    public function installed_learner_activities(): array {
        return $this->audit_learner_activities_metadata();
    }

    /**
     * Audits the optional root-level installed learner activity metadata.
     *
     * @return array<string, array{nodeType: string, dataDefinition: string, recordDefinition: string}>
     */
    private function audit_learner_activities_metadata(): array {
        if (!property_exists($this->schema, self::LEARNER_ACTIVITIES_METADATA_KEYWORD)) {
            return [];
        }

        $metadata = $this->schema->{self::LEARNER_ACTIVITIES_METADATA_KEYWORD};
        if (!($metadata instanceof \stdClass)) {
            throw new \invalid_parameter_exception('JSON schema learner activity metadata must be an object');
        }
        $entries = get_object_vars($metadata);
        if ($entries === []) {
            throw new \invalid_parameter_exception('JSON schema learner activity metadata must be non-empty');
        }

        $definitions = $this->schema->definitions ?? null;
        if (!($definitions instanceof \stdClass)) {
            throw new \invalid_parameter_exception('JSON schema definitions must be an object');
        }
        $kindschema = $definitions->LearnerActivityKind ?? null;
        if ($kindschema instanceof \stdClass && is_array($kindschema->enum ?? null)) {
            $enumkinds = $kindschema->enum;
            $metadatakinds = array_keys($entries);
            sort($enumkinds);
            sort($metadatakinds);
            if ($enumkinds !== $metadatakinds) {
                throw new \invalid_parameter_exception(
                    'JSON schema learner activity metadata does not match LearnerActivityKind',
                );
            }
        }

        $audited = [];
        $seennodetypes = [];
        foreach ($entries as $kind => $entry) {
            if (!is_string($kind) || trim($kind) === '' || !($entry instanceof \stdClass)) {
                throw new \invalid_parameter_exception('JSON schema learner activity metadata entry is invalid');
            }
            $fields = get_object_vars($entry);
            $fieldnames = array_keys($fields);
            sort($fieldnames);
            if ($fieldnames !== ['dataDefinition', 'nodeType', 'recordDefinition']) {
                throw new \invalid_parameter_exception('JSON schema learner activity metadata entry is invalid: ' . $kind);
            }
            $nodetype = $fields['nodeType'];
            $datadef = $fields['dataDefinition'];
            $recorddef = $fields['recordDefinition'];
            if (
                !is_string($nodetype)
                || trim($nodetype) === ''
                || isset($seennodetypes[$nodetype])
                || !is_string($datadef)
                || !property_exists($definitions, $datadef)
                || !is_string($recorddef)
                || !property_exists($definitions, $recorddef)
            ) {
                throw new \invalid_parameter_exception('JSON schema learner activity metadata entry is invalid: ' . $kind);
            }
            $seennodetypes[$nodetype] = true;
            $audited[$kind] = [
                'nodeType' => $nodetype,
                'dataDefinition' => $datadef,
                'recordDefinition' => $recorddef,
            ];
        }

        return $audited;
    }

    /**
     * Loads the optional bundle-level semantic manifest.
     *
     * @return array<string, true>
     */
    private function read_semantic_manifest(): array {
        if (!property_exists($this->schema, self::SEMANTIC_MANIFEST_KEYWORD)) {
            return [];
        }

        $manifest = $this->schema->{self::SEMANTIC_MANIFEST_KEYWORD};
        if (!is_array($manifest) || !array_is_list($manifest) || $manifest === []) {
            throw new \invalid_parameter_exception('JSON schema semantic manifest must be a non-empty array');
        }

        $declared = [];
        foreach ($manifest as $semantic) {
            if (
                !is_string($semantic)
                || !in_array(
                    $semantic,
                    [self::SCORE_SEMANTIC_VERSION, self::SPATIAL_PLACEMENT_SEMANTIC_VERSION],
                    true,
                )
                || isset($declared[$semantic])
            ) {
                throw new \invalid_parameter_exception('JSON schema semantic manifest is malformed or unsupported');
            }
            $declared[$semantic] = true;
        }
        return $declared;
    }

    /**
     * Checks the portable JSON integer domain used by canonical Score tuples.
     *
     * @param mixed $value Value.
     * @return bool
     */
    private function is_safe_integer(mixed $value): bool {
        return (is_int($value) || is_float($value))
            && is_finite((float) $value)
            && floor((float) $value) === (float) $value
            && $value >= self::MIN_SAFE_INTEGER
            && $value <= self::MAX_SAFE_INTEGER;
    }

    /**
     * Resolves reference.
     *
     * @param string $reference Reference.
     * @return \stdClass
     */
    private function resolve_reference(string $reference): \stdClass {
        if (!str_starts_with($reference, '#/')) {
            throw new \invalid_parameter_exception('Only local JSON schema references are supported');
        }

        $current = $this->schema;
        foreach (explode('/', substr($reference, 2)) as $token) {
            $token = str_replace(['~1', '~0'], ['/', '~'], $token);
            if ($current instanceof \stdClass && property_exists($current, $token)) {
                $current = $current->{$token};
                continue;
            }
            if (is_array($current) && ctype_digit($token) && array_key_exists((int) $token, $current)) {
                $current = $current[(int) $token];
                continue;
            }
            throw new \invalid_parameter_exception('JSON schema reference does not resolve: ' . $reference);
        }

        if (!($current instanceof \stdClass)) {
            throw new \invalid_parameter_exception('JSON schema reference is not a schema: ' . $reference);
        }
        return $current;
    }

    /**
     * Checks whether a value matches a schema type.
     *
     * @param mixed $value Value.
     * @param string $type Type.
     * @return bool
     */
    private function matches_type(mixed $value, string $type): bool {
        return match ($type) {
            'array' => is_array($value) && array_is_list($value),
            'boolean' => is_bool($value),
            'integer' => is_int($value) || (is_float($value) && is_finite($value) && floor($value) === $value),
            'null' => $value === null,
            'number' => $this->is_json_number($value),
            'object' => $this->object_properties($value) !== null,
            'string' => is_string($value),
            default => false,
        };
    }

    /**
     * Returns object properties.
     *
     * @param mixed $value Value.
     * @return array|null
     */
    private function object_properties(mixed $value): ?array {
        if ($value instanceof \stdClass) {
            return get_object_vars($value);
        }
        if (is_array($value) && !array_is_list($value)) {
            return $value;
        }
        return null;
    }

    /**
     * Checks whether json number.
     *
     * @param mixed $value Value.
     * @return bool
     */
    private function is_json_number(mixed $value): bool {
        return (is_int($value) || is_float($value)) && is_finite((float) $value);
    }

    /**
     * Checks whether two JSON values are equivalent.
     *
     * @param mixed $left Left.
     * @param mixed $right Right.
     * @return bool
     */
    private function json_values_equal(mixed $left, mixed $right): bool {
        if ($this->is_json_number($left) && $this->is_json_number($right)) {
            return (float) $left === (float) $right;
        }

        $leftobject = $this->object_properties($left);
        $rightobject = $this->object_properties($right);
        if ($leftobject !== null || $rightobject !== null) {
            if ($leftobject === null || $rightobject === null || count($leftobject) !== count($rightobject)) {
                return false;
            }
            foreach ($leftobject as $key => $value) {
                if (!array_key_exists($key, $rightobject) || !$this->json_values_equal($value, $rightobject[$key])) {
                    return false;
                }
            }
            return true;
        }

        if (is_array($left) || is_array($right)) {
            if (!is_array($left) || !is_array($right) || count($left) !== count($right)) {
                return false;
            }
            foreach ($left as $index => $value) {
                if (!$this->json_values_equal($value, $right[$index])) {
                    return false;
                }
            }
            return true;
        }

        return $left === $right;
    }

    /**
     * Returns pattern expression.
     *
     * @param string $pattern Pattern.
     * @return string
     */
    private function pattern_expression(string $pattern): string {
        return '~' . str_replace('~', '\\~', $pattern) . '~u';
    }

    /**
     * Checks whether rfc3339 datetime.
     *
     * @param string $value Value.
     * @return bool
     */
    private function is_rfc3339_datetime(string $value): bool {
        $matched = preg_match(
            '/^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:(?:[0-5]\d|60)(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/',
            $value,
            $parts,
        );
        return $matched === 1 && checkdate((int) $parts[2], (int) $parts[3], (int) $parts[1]);
    }
}

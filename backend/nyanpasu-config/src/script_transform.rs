//! Pure domain model, JSON Schema (Draft 2020-12 subset) + JSON Forms `uiSchema`
//! validation, option value validation, default resolution, and secret redaction
//! for declarative `defineTransform` scripts.
//!
//! Kept in the foundation layer (`nyanpasu-config`) with zero runtime engine,
//! database, async, or GUI dependencies so the script runner, core reconciler,
//! RPC commands, and generated TypeScript bindings share one source of truth.

use std::collections::{BTreeMap, BTreeSet};

use indexmap::IndexMap;
use regex::RegexBuilder;
use serde::{Deserialize, Serialize};
use snafu::Snafu;
use specta::Type;

/// Maximum ASCII byte length of an option property key (`^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$`).
pub const MAX_OPTION_KEY_LEN: usize = 64;

/// Maximum number of option properties allowed in a single [`ScriptJsonSchema`].
pub const MAX_MANIFEST_FIELDS: usize = 64;

/// Maximum number of selectable choices allowed in a single `enum` or `oneOf` field.
pub const MAX_SELECT_CHOICES: usize = 256;

/// Maximum serialized JSON byte size of persisted `ScriptTransform.options` (64 KiB).
pub const MAX_OPTIONS_JSON_BYTES: usize = 64 * 1024;

/// Upper bound on items in an `array` option property.
pub const MAX_STRING_LIST_ITEMS_CAP: u32 = 1024;

/// Maximum number of comparison items in a `uiSchema` rule `condition.schema.enum`.
pub const MAX_CONDITION_VALUES: usize = 64;

/// Maximum nesting depth of `uiSchema` layout containers.
pub const MAX_UI_SCHEMA_DEPTH: usize = 8;

/// Maximum total elements allowed in a single `uiSchema` tree.
pub const MAX_UI_SCHEMA_ELEMENTS: usize = 128;

/// Maximum character length of `meta.name` and `schema.title`.
pub const MAX_META_NAME_LEN: usize = 128;

/// Maximum character length of `meta.version`.
pub const MAX_META_VERSION_LEN: usize = 64;

/// Maximum character length of `meta.author`.
pub const MAX_META_AUTHOR_LEN: usize = 128;

/// Maximum character length of `meta.description` and `schema.description`.
pub const MAX_META_DESCRIPTION_LEN: usize = 1024;

/// Maximum character length of a property `title` or `Control.label`.
pub const MAX_FIELD_LABEL_LEN: usize = 128;

/// Maximum character length of a `Group.label`.
pub const MAX_FIELD_GROUP_LEN: usize = 128;

/// Maximum character length of a property or layout `description`.
pub const MAX_FIELD_DESCRIPTION_LEN: usize = 1024;

/// Maximum character length of a `Control.options.placeholder`.
pub const MAX_FIELD_PLACEHOLDER_LEN: usize = 256;

/// Maximum character length of a string validation `pattern` regular expression.
pub const MAX_PATTERN_LEN: usize = 512;

/// Compiled DFA/NFA size limit for user-declared option validation patterns (1 MiB).
const REGEX_COMPILED_SIZE_LIMIT: usize = 1024 * 1024;

/// Maximum character length of a `oneOf` choice `title`.
pub const MAX_CHOICE_LABEL_LEN: usize = 128;

/// Maximum character length of an `enum` or `oneOf.const` choice value.
pub const MAX_CHOICE_VALUE_LEN: usize = 256;

/// Maximum character length of a `oneOf` choice `description`.
pub const MAX_CHOICE_DESCRIPTION_LEN: usize = 512;

/// JSON Pointer prefix used by JSON Forms `Control.scope` and `rule.condition.scope`.
pub const JSON_FORMS_PROPERTIES_SCOPE_PREFIX: &str = "#/properties/";

/// Allowed `$schema` dialect identifiers when explicitly specified on [`ScriptJsonSchema`].
pub const ALLOWED_JSON_SCHEMA_DIALECTS: &[&str] = &[
    "https://json-schema.org/draft/2020-12/schema",
    "http://json-schema.org/draft/2020-12/schema",
    "https://json-schema.org/draft-07/schema#",
    "http://json-schema.org/draft-07/schema#",
    "https://json-schema.org/draft-07/schema",
    "http://json-schema.org/draft-07/schema",
];

/// Placeholder substituted for secret/password option values in logs and diagnostics.
pub const REDACTED_SECRET_PLACEHOLDER: &str = "[REDACTED]";

#[allow(clippy::trivially_copy_pass_by_ref)]
const fn is_false(value: &bool) -> bool {
    !*value
}

fn default_object_type() -> String {
    "object".to_owned()
}

fn default_string_type() -> String {
    "string".to_owned()
}

/// Declarative metadata, JSON Schema (Draft 2020-12), and optional JSON Forms
/// `uiSchema` extracted from a `defineTransform(...)` script.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Type)]
pub struct ScriptManifest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meta: Option<ScriptTransformMeta>,
    /// Root JSON Schema (`type: "object"`) preserving property declaration order.
    #[serde(default)]
    pub schema: ScriptJsonSchema,
    /// Optional JSON Forms layout, control options, and visibility/enablement rules.
    #[serde(
        default,
        rename = "uiSchema",
        alias = "uischema",
        alias = "ui_schema",
        skip_serializing_if = "Option::is_none"
    )]
    pub ui_schema: Option<UiSchemaElement>,
}

/// Optional descriptive metadata declared inside `defineTransform({ meta })`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ScriptTransformMeta {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
}

/// Root JSON Schema (`type: "object"`) describing script-configurable options.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct ScriptJsonSchema {
    #[serde(default, rename = "$schema", skip_serializing_if = "Option::is_none")]
    pub schema_uri: Option<String>,
    #[serde(rename = "type", default = "default_object_type")]
    pub schema_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Option property schemas in the exact insertion order declared by the script.
    #[serde(default)]
    pub properties: IndexMap<String, ScriptPropertySchema>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub required: Vec<String>,
    #[serde(
        default,
        rename = "additionalProperties",
        skip_serializing_if = "Option::is_none"
    )]
    pub additional_properties: Option<bool>,
}

impl Default for ScriptJsonSchema {
    fn default() -> Self {
        Self {
            schema_uri: None,
            schema_type: default_object_type(),
            title: None,
            description: None,
            properties: IndexMap::new(),
            required: Vec::new(),
            additional_properties: None,
        }
    }
}

/// One labeled constant entry inside a JSON Schema `oneOf` enum list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct JsonSchemaChoice {
    #[serde(rename = "const")]
    pub const_value: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

/// Element schema for `type: "array"` script option properties.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ScriptArrayItemsSchema {
    #[serde(rename = "type", default = "default_string_type")]
    pub schema_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pattern: Option<String>,
    #[serde(default, rename = "minLength", skip_serializing_if = "Option::is_none")]
    pub min_length: Option<u32>,
    #[serde(default, rename = "maxLength", skip_serializing_if = "Option::is_none")]
    pub max_length: Option<u32>,
    #[serde(default, rename = "enum", skip_serializing_if = "Option::is_none")]
    pub enum_values: Option<Vec<String>>,
    #[serde(default, rename = "oneOf", skip_serializing_if = "Option::is_none")]
    pub one_of: Option<Vec<JsonSchemaChoice>>,
}

impl Default for ScriptArrayItemsSchema {
    fn default() -> Self {
        Self {
            schema_type: default_string_type(),
            pattern: None,
            min_length: None,
            max_length: None,
            enum_values: None,
            one_of: None,
        }
    }
}

impl ScriptArrayItemsSchema {
    /// Returns the allowed choice values if this array represents a multi-select enum.
    #[must_use]
    pub fn allowed_choice_values(&self) -> Option<Vec<&str>> {
        if let Some(one_of) = &self.one_of {
            Some(one_of.iter().map(|c| c.const_value.as_str()).collect())
        } else {
            self.enum_values
                .as_ref()
                .map(|vals| vals.iter().map(String::as_str).collect())
        }
    }
}

/// Strictly controlled JSON Schema Draft 2020-12 property primitives.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ScriptPropertySchema {
    Boolean {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<bool>,
    },
    String {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        format: Option<String>,
        #[serde(default, rename = "writeOnly", skip_serializing_if = "is_false")]
        write_only: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pattern: Option<String>,
        #[serde(default, rename = "minLength", skip_serializing_if = "Option::is_none")]
        min_length: Option<u32>,
        #[serde(default, rename = "maxLength", skip_serializing_if = "Option::is_none")]
        max_length: Option<u32>,
        #[serde(default, rename = "enum", skip_serializing_if = "Option::is_none")]
        enum_values: Option<Vec<String>>,
        #[serde(default, rename = "oneOf", skip_serializing_if = "Option::is_none")]
        one_of: Option<Vec<JsonSchemaChoice>>,
    },
    Number {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        minimum: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        maximum: Option<f64>,
        #[serde(
            default,
            rename = "multipleOf",
            skip_serializing_if = "Option::is_none"
        )]
        multiple_of: Option<f64>,
    },
    Integer {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<i64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        minimum: Option<i64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        maximum: Option<i64>,
        #[serde(
            default,
            rename = "multipleOf",
            skip_serializing_if = "Option::is_none"
        )]
        multiple_of: Option<i64>,
    },
    Array {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<Vec<String>>,
        items: ScriptArrayItemsSchema,
        #[serde(default, rename = "minItems", skip_serializing_if = "Option::is_none")]
        min_items: Option<u32>,
        #[serde(default, rename = "maxItems", skip_serializing_if = "Option::is_none")]
        max_items: Option<u32>,
        #[serde(default, rename = "uniqueItems", skip_serializing_if = "is_false")]
        unique_items: bool,
    },
}

impl ScriptPropertySchema {
    /// Returns the JSON Schema primitive `type` name.
    #[must_use]
    pub const fn type_name(&self) -> &'static str {
        match self {
            Self::Boolean { .. } => "boolean",
            Self::String { .. } => "string",
            Self::Number { .. } => "number",
            Self::Integer { .. } => "integer",
            Self::Array { .. } => "array",
        }
    }

    /// Converts the property's declared `default` to [`serde_json::Value`], if present.
    #[must_use]
    pub fn default_json_value(&self) -> Option<serde_json::Value> {
        match self {
            Self::Boolean { default, .. } => default.map(serde_json::Value::Bool),
            Self::String { default, .. } => default.clone().map(serde_json::Value::String),
            Self::Number { default, .. } => {
                default.and_then(|n| serde_json::Number::from_f64(n).map(serde_json::Value::Number))
            }
            Self::Integer { default, .. } => {
                default.map(|i| serde_json::Value::Number(serde_json::Number::from(i)))
            }
            Self::Array { default, .. } => default.as_ref().map(|items| {
                serde_json::Value::Array(
                    items
                        .iter()
                        .cloned()
                        .map(serde_json::Value::String)
                        .collect(),
                )
            }),
        }
    }

    /// Whether this property schema itself marks the value as a secret (`format: "password"` or `writeOnly: true`).
    #[must_use]
    pub fn is_schema_secret(&self) -> bool {
        match self {
            Self::String {
                format, write_only, ..
            } => *write_only || format.as_deref() == Some("password"),
            _ => false,
        }
    }

    /// Allowed choice strings if this is a string property with `enum` or `oneOf`.
    #[must_use]
    pub fn allowed_string_choices(&self) -> Option<Vec<&str>> {
        match self {
            Self::String {
                enum_values,
                one_of,
                ..
            } => {
                if let Some(choices) = one_of {
                    Some(choices.iter().map(|c| c.const_value.as_str()).collect())
                } else {
                    enum_values
                        .as_ref()
                        .map(|vals| vals.iter().map(String::as_str).collect())
                }
            }
            _ => None,
        }
    }
}

/// JSON Forms rule effect (`SHOW`, `HIDE`, `ENABLE`, `DISABLE`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "UPPERCASE")]
pub enum UiRuleEffect {
    Show,
    Hide,
    Enable,
    Disable,
}

/// JSON Schema predicate inside a JSON Forms [`UiRuleCondition`].
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Type)]
pub struct UiConditionSchema {
    #[serde(default, rename = "const", skip_serializing_if = "Option::is_none")]
    pub const_value: Option<serde_json::Value>,
    #[serde(default, rename = "enum", skip_serializing_if = "Option::is_none")]
    pub enum_values: Option<Vec<serde_json::Value>>,
}

/// Declarative JSON Forms `SchemaBasedCondition` (`{ scope: "#/properties/<key>", schema: { const | enum } }`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct UiRuleCondition {
    pub scope: String,
    pub schema: UiConditionSchema,
}

impl UiRuleCondition {
    /// Evaluates whether this condition matches `effective_values`.
    #[must_use]
    pub fn matches(&self, effective_values: &BTreeMap<String, serde_json::Value>) -> bool {
        let Some(key) = parse_property_scope(&self.scope) else {
            return false;
        };
        let Some(actual) = effective_values.get(key) else {
            return false;
        };
        if let Some(expected) = &self.schema.const_value {
            json_values_equal(actual, expected)
        } else if let Some(candidates) = &self.schema.enum_values {
            candidates
                .iter()
                .any(|item| json_values_equal(actual, item))
        } else {
            false
        }
    }
}

/// Declarative JSON Forms visibility or enablement rule.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct UiRule {
    pub effect: UiRuleEffect,
    pub condition: UiRuleCondition,
}

/// Rendering hints inside a JSON Forms `Control.options` object.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct UiControlOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placeholder: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub multi: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
}

/// Standard JSON Forms `uischema` layout and control tree.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(tag = "type")]
pub enum UiSchemaElement {
    VerticalLayout {
        elements: Vec<UiSchemaElement>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rule: Option<UiRule>,
    },
    HorizontalLayout {
        elements: Vec<UiSchemaElement>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rule: Option<UiRule>,
    },
    Group {
        label: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        elements: Vec<UiSchemaElement>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rule: Option<UiRule>,
    },
    Control {
        scope: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        options: Option<UiControlOptions>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rule: Option<UiRule>,
    },
}

/// Snapshot returned by script transform options inspection and mutations.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Type)]
pub struct ScriptTransformOptionsSnapshot {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub manifest: Option<ScriptManifest>,
    #[serde(default)]
    pub saved_values: BTreeMap<String, serde_json::Value>,
    #[serde(default)]
    pub effective_values: BTreeMap<String, serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schema_error: Option<String>,
}

/// Validation errors detected in a script's `defineTransform` JSON Schema or `uiSchema`.
#[derive(Debug, Clone, PartialEq, Snafu, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ScriptManifestValidationError {
    #[snafu(display("meta.{field} length {len} exceeds maximum of {max} characters"))]
    MetaFieldTooLong { field: String, len: u32, max: u32 },

    #[snafu(display("unsupported JSON Schema dialect '{dialect}'"))]
    UnsupportedSchemaDialect { dialect: String },

    #[snafu(display("root JSON Schema type must be 'object', found '{found}'"))]
    InvalidRootSchemaType { found: String },

    #[snafu(display("root JSON Schema additionalProperties cannot be true"))]
    AdditionalPropertiesForbidden,

    #[snafu(display("script schema declares {count} properties, exceeding limit of {max}"))]
    TooManyFields { count: u32, max: u32 },

    #[snafu(display(
        "invalid property key '{key}'; keys must match ^[a-zA-Z_][a-zA-Z0-9_-]{{0,63}}$"
    ))]
    InvalidFieldKey { key: String },

    #[snafu(display("schema.required contains unknown property '{key}'"))]
    UnknownRequiredProperty { key: String },

    #[snafu(display("schema.required contains duplicate property '{key}'"))]
    DuplicateRequiredProperty { key: String },

    #[snafu(display("property '{key}' {attribute} cannot be empty"))]
    EmptyTextAttribute { key: String, attribute: String },

    #[snafu(display(
        "property '{key}' {attribute} length {len} exceeds maximum of {max} characters"
    ))]
    TextAttributeTooLong {
        key: String,
        attribute: String,
        len: u32,
        max: u32,
    },

    #[snafu(display("property '{key}' unsupported string format '{format}'"))]
    UnsupportedFormat { key: String, format: String },

    #[snafu(display(
        "property '{key}' minLength ({min}) cannot be greater than maxLength ({max})"
    ))]
    InvalidLengthBounds { key: String, min: u32, max: u32 },

    #[snafu(display("property '{key}' has invalid regex pattern: {reason}"))]
    InvalidPattern { key: String, reason: String },

    #[snafu(display("property '{key}' has non-finite or invalid number constraint: {reason}"))]
    InvalidNumberConstraint { key: String, reason: String },

    #[snafu(display("property '{key}' cannot declare both `enum` and `oneOf`"))]
    ConflictingChoicesKeywords { key: String },

    #[snafu(display("property '{key}' must declare between 1 and {max} choices (found {count})"))]
    InvalidChoicesCount { key: String, count: u32, max: u32 },

    #[snafu(display("property '{key}' contains duplicate choice value '{value}'"))]
    DuplicateChoiceValue { key: String, value: String },

    #[snafu(display("array property '{key}' items.type must be 'string', found '{found}'"))]
    UnsupportedArrayItemsType { key: String, found: String },

    #[snafu(display("array property '{key}' bounds are invalid: {reason}"))]
    InvalidArrayBounds { key: String, reason: String },

    #[snafu(display("property '{key}' default value is invalid: {reason}"))]
    InvalidDefaultValue { key: String, reason: String },

    #[snafu(display("uiSchema exceeds maximum nesting depth of {max}"))]
    UiSchemaTooDeep { max: u32 },

    #[snafu(display("uiSchema exceeds maximum element count of {max}"))]
    UiSchemaTooManyElements { max: u32 },

    #[snafu(display(
        "invalid uiSchema scope '{scope}'; expected '#/properties/<key>' referencing a declared property"
    ))]
    InvalidUiScope { scope: String },

    #[snafu(display("uiSchema binds multiple Control elements to property '{key}'"))]
    DuplicateControlScope { key: String },

    #[snafu(display("uiSchema rule on property '{key}' cannot reference itself"))]
    SelfReferencingRule { key: String },

    #[snafu(display("uiSchema rule has invalid condition: {reason}"))]
    InvalidRuleCondition { reason: String },
}

/// Validation errors detected when checking user-supplied option values against a [`ScriptManifest`].
#[derive(Debug, Clone, PartialEq, Snafu, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ScriptOptionsValidationError {
    #[snafu(display(
        "serialized script options size {size_bytes} bytes exceeds limit of {max_bytes} bytes"
    ))]
    PayloadTooLarge { size_bytes: u32, max_bytes: u32 },

    #[snafu(display("unknown script option '{key}'"))]
    UnknownOption { key: String },

    #[snafu(display("required script option '{key}' is missing"))]
    MissingRequired { key: String },

    #[snafu(display("script option '{key}' expects type '{expected}'"))]
    InvalidType { key: String, expected: String },

    #[snafu(display("script option '{key}' must be an integer"))]
    ExpectedInteger { key: String },

    #[snafu(display("script option '{key}' value {value} is out of allowed range"))]
    NumberOutOfRange {
        key: String,
        value: f64,
        min: Option<f64>,
        max: Option<f64>,
    },

    #[snafu(display("script option '{key}' value {value} is not a multiple of {multiple_of}"))]
    NotMultipleOf {
        key: String,
        value: f64,
        multiple_of: f64,
    },

    #[snafu(display("script option '{key}' length {len} is shorter than minLength {min}"))]
    StringTooShort { key: String, len: u32, min: u32 },

    #[snafu(display("script option '{key}' length {len} exceeds maxLength {max}"))]
    StringTooLong { key: String, len: u32, max: u32 },

    #[snafu(display("script option '{key}' does not match required pattern '{pattern}'"))]
    PatternMismatch { key: String, pattern: String },

    #[snafu(display("script option '{key}' value '{value}' is not one of the allowed choices"))]
    InvalidChoice { key: String, value: String },

    #[snafu(display("script option '{key}' contains duplicate item '{value}'"))]
    DuplicateArrayItem { key: String, value: String },

    #[snafu(display("script option '{key}' element at index {index} is invalid: {reason}"))]
    InvalidListElement {
        key: String,
        index: u32,
        reason: String,
    },

    #[snafu(display("script option '{key}' has {len} items, fewer than minItems {min}"))]
    TooFewItems { key: String, len: u32, min: u32 },

    #[snafu(display("script option '{key}' has {len} items, exceeding maxItems {max}"))]
    TooManyItems { key: String, len: u32, max: u32 },
}

/// Checks whether `key` satisfies `^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$`.
#[must_use]
pub fn is_valid_option_key(key: &str) -> bool {
    let bytes = key.as_bytes();
    if bytes.is_empty() || bytes.len() > MAX_OPTION_KEY_LEN {
        return false;
    }
    let first = bytes[0];
    if !(first.is_ascii_alphabetic() || first == b'_') {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-')
}

/// Extracts `<key>` from a JSON Forms property scope pointer (`#/properties/<key>`).
#[must_use]
pub fn parse_property_scope(scope: &str) -> Option<&str> {
    let rest = scope.strip_prefix(JSON_FORMS_PROPERTIES_SCOPE_PREFIX)?;
    if is_valid_option_key(rest) {
        Some(rest)
    } else {
        None
    }
}

fn compile_option_regex(pattern: &str) -> Result<regex::Regex, String> {
    RegexBuilder::new(pattern)
        .size_limit(REGEX_COMPILED_SIZE_LIMIT)
        .build()
        .map_err(|err| err.to_string())
}

fn check_meta_text(
    field: &str,
    value: Option<&String>,
    max: usize,
) -> Result<(), ScriptManifestValidationError> {
    if let Some(text) = value {
        let len = text.chars().count();
        if len > max {
            return Err(ScriptManifestValidationError::MetaFieldTooLong {
                field: field.to_owned(),
                len: len as u32,
                max: max as u32,
            });
        }
    }
    Ok(())
}

fn check_field_text(
    key: &str,
    attribute: &str,
    text: &str,
    require_non_blank: bool,
    max: usize,
) -> Result<(), ScriptManifestValidationError> {
    if require_non_blank && text.trim().is_empty() {
        return Err(ScriptManifestValidationError::EmptyTextAttribute {
            key: key.to_owned(),
            attribute: attribute.to_owned(),
        });
    }
    let len = text.chars().count();
    if len > max {
        return Err(ScriptManifestValidationError::TextAttributeTooLong {
            key: key.to_owned(),
            attribute: attribute.to_owned(),
            len: len as u32,
            max: max as u32,
        });
    }
    Ok(())
}

fn validate_enum_or_one_of(
    key: &str,
    enum_values: Option<&Vec<String>>,
    one_of: Option<&Vec<JsonSchemaChoice>>,
) -> Result<(), ScriptManifestValidationError> {
    if enum_values.is_some() && one_of.is_some() {
        return Err(ScriptManifestValidationError::ConflictingChoicesKeywords {
            key: key.to_owned(),
        });
    }

    if let Some(vals) = enum_values {
        if vals.is_empty() || vals.len() > MAX_SELECT_CHOICES {
            return Err(ScriptManifestValidationError::InvalidChoicesCount {
                key: key.to_owned(),
                count: vals.len() as u32,
                max: MAX_SELECT_CHOICES as u32,
            });
        }
        let mut seen = BTreeSet::new();
        for (idx, val) in vals.iter().enumerate() {
            check_field_text(
                key,
                &format!("enum[{idx}]"),
                val,
                false,
                MAX_CHOICE_VALUE_LEN,
            )?;
            if !seen.insert(val.as_str()) {
                return Err(ScriptManifestValidationError::DuplicateChoiceValue {
                    key: key.to_owned(),
                    value: val.clone(),
                });
            }
        }
    }

    if let Some(choices) = one_of {
        if choices.is_empty() || choices.len() > MAX_SELECT_CHOICES {
            return Err(ScriptManifestValidationError::InvalidChoicesCount {
                key: key.to_owned(),
                count: choices.len() as u32,
                max: MAX_SELECT_CHOICES as u32,
            });
        }
        let mut seen = BTreeSet::new();
        for (idx, choice) in choices.iter().enumerate() {
            check_field_text(
                key,
                &format!("oneOf[{idx}].const"),
                &choice.const_value,
                false,
                MAX_CHOICE_VALUE_LEN,
            )?;
            if let Some(title) = &choice.title {
                check_field_text(
                    key,
                    &format!("oneOf[{idx}].title"),
                    title,
                    true,
                    MAX_CHOICE_LABEL_LEN,
                )?;
            }
            if let Some(desc) = &choice.description {
                check_field_text(
                    key,
                    &format!("oneOf[{idx}].description"),
                    desc,
                    false,
                    MAX_CHOICE_DESCRIPTION_LEN,
                )?;
            }
            if !seen.insert(choice.const_value.as_str()) {
                return Err(ScriptManifestValidationError::DuplicateChoiceValue {
                    key: key.to_owned(),
                    value: choice.const_value.clone(),
                });
            }
        }
    }

    Ok(())
}

fn validate_pattern_attr(
    key: &str,
    attribute: &str,
    pattern: &str,
) -> Result<regex::Regex, ScriptManifestValidationError> {
    check_field_text(key, attribute, pattern, true, MAX_PATTERN_LEN)?;
    compile_option_regex(pattern).map_err(|reason| ScriptManifestValidationError::InvalidPattern {
        key: key.to_owned(),
        reason,
    })
}

fn json_values_equal(left: &serde_json::Value, right: &serde_json::Value) -> bool {
    match (left, right) {
        (serde_json::Value::Number(a), serde_json::Value::Number(b)) => a.as_f64() == b.as_f64(),
        _ => left == right,
    }
}

fn is_multiple_of_f64(value: f64, step: f64) -> bool {
    let quotient = value / step;
    let nearest = quotient.round();
    (quotient - nearest).abs() <= 1e-9
}

fn condition_literal_compatible_with_property(
    target_key: &str,
    target: &ScriptPropertySchema,
    value: &serde_json::Value,
) -> Result<(), String> {
    match target {
        ScriptPropertySchema::Boolean { .. } => {
            if !value.is_boolean() {
                return Err(format!(
                    "referenced property '{target_key}' is boolean, so condition value must be a boolean"
                ));
            }
        }
        ScriptPropertySchema::String { .. } => {
            let Some(s) = value.as_str() else {
                return Err(format!(
                    "referenced property '{target_key}' is string, so condition value must be a string"
                ));
            };
            if let Some(choices) = target.allowed_string_choices()
                && !choices.contains(&s)
            {
                return Err(format!(
                    "condition value '{s}' is not a valid choice of '{target_key}'"
                ));
            }
        }
        ScriptPropertySchema::Number { .. } => {
            let Some(num) = value.as_f64() else {
                return Err(format!(
                    "referenced property '{target_key}' is number, so condition value must be a finite number"
                ));
            };
            if !num.is_finite() {
                return Err("condition number value must be finite".to_owned());
            }
        }
        ScriptPropertySchema::Integer { .. } => {
            let is_int = value.as_i64().is_some()
                || value
                    .as_f64()
                    .is_some_and(|n| n.is_finite() && n.fract() == 0.0);
            if !is_int {
                return Err(format!(
                    "referenced property '{target_key}' is integer, so condition value must be an integer"
                ));
            }
        }
        ScriptPropertySchema::Array { .. } => {
            let Some(arr) = value.as_array() else {
                return Err(format!(
                    "referenced property '{target_key}' is array, so condition value must be an array of strings"
                ));
            };
            if arr.len() > MAX_STRING_LIST_ITEMS_CAP as usize {
                return Err(format!(
                    "condition array length {} exceeds cap {}",
                    arr.len(),
                    MAX_STRING_LIST_ITEMS_CAP
                ));
            }
            if !arr.iter().all(serde_json::Value::is_string) {
                return Err(format!(
                    "referenced property '{target_key}' condition array elements must all be strings"
                ));
            }
        }
    }
    Ok(())
}

impl ScriptManifest {
    /// Collects the set of option property keys marked as secrets in either
    /// `schema` (`format: "password"` / `writeOnly: true`) or `uiSchema`
    /// (`Control.options.format == "password"`).
    #[must_use]
    pub fn secret_property_keys(&self) -> BTreeSet<String> {
        let mut secrets = BTreeSet::new();
        for (key, prop) in &self.schema.properties {
            if prop.is_schema_secret() {
                secrets.insert(key.clone());
            }
        }
        if let Some(ui) = &self.ui_schema {
            collect_ui_secret_keys(ui, &self.schema.properties, &mut secrets);
        }
        secrets
    }

    /// Validates all metadata bounds, JSON Schema Draft 2020-12 subset rules,
    /// regex patterns, numeric/array bounds, defaults, and `uiSchema` scopes/rules.
    pub fn validate(&self) -> Result<(), ScriptManifestValidationError> {
        if let Some(meta) = &self.meta {
            check_meta_text("name", meta.name.as_ref(), MAX_META_NAME_LEN)?;
            check_meta_text("version", meta.version.as_ref(), MAX_META_VERSION_LEN)?;
            check_meta_text("author", meta.author.as_ref(), MAX_META_AUTHOR_LEN)?;
            check_meta_text(
                "description",
                meta.description.as_ref(),
                MAX_META_DESCRIPTION_LEN,
            )?;
        }

        if let Some(dialect) = &self.schema.schema_uri
            && !ALLOWED_JSON_SCHEMA_DIALECTS.contains(&dialect.as_str())
        {
            return Err(ScriptManifestValidationError::UnsupportedSchemaDialect {
                dialect: dialect.clone(),
            });
        }

        if self.schema.schema_type != "object" {
            return Err(ScriptManifestValidationError::InvalidRootSchemaType {
                found: self.schema.schema_type.clone(),
            });
        }

        if self.schema.additional_properties == Some(true) {
            return Err(ScriptManifestValidationError::AdditionalPropertiesForbidden);
        }

        check_meta_text(
            "schema.title",
            self.schema.title.as_ref(),
            MAX_META_NAME_LEN,
        )?;
        check_meta_text(
            "schema.description",
            self.schema.description.as_ref(),
            MAX_META_DESCRIPTION_LEN,
        )?;

        if self.schema.properties.len() > MAX_MANIFEST_FIELDS {
            return Err(ScriptManifestValidationError::TooManyFields {
                count: self.schema.properties.len() as u32,
                max: MAX_MANIFEST_FIELDS as u32,
            });
        }

        for (key, prop) in &self.schema.properties {
            if !is_valid_option_key(key) {
                return Err(ScriptManifestValidationError::InvalidFieldKey { key: key.clone() });
            }
            validate_property_schema(key, prop)?;
        }

        let mut seen_required = BTreeSet::new();
        for req_key in &self.schema.required {
            if !self.schema.properties.contains_key(req_key) {
                return Err(ScriptManifestValidationError::UnknownRequiredProperty {
                    key: req_key.clone(),
                });
            }
            if !seen_required.insert(req_key.as_str()) {
                return Err(ScriptManifestValidationError::DuplicateRequiredProperty {
                    key: req_key.clone(),
                });
            }
        }

        if let Some(ui) = &self.ui_schema {
            let mut total_elements = 0usize;
            let mut seen_controls = BTreeSet::new();
            validate_ui_element(
                ui,
                1,
                &mut total_elements,
                &mut seen_controls,
                &self.schema.properties,
            )?;
        }

        Ok(())
    }
}

fn collect_ui_secret_keys(
    element: &UiSchemaElement,
    properties: &IndexMap<String, ScriptPropertySchema>,
    secrets: &mut BTreeSet<String>,
) {
    match element {
        UiSchemaElement::VerticalLayout { elements, .. }
        | UiSchemaElement::HorizontalLayout { elements, .. }
        | UiSchemaElement::Group { elements, .. } => {
            for child in elements {
                collect_ui_secret_keys(child, properties, secrets);
            }
        }
        UiSchemaElement::Control { scope, options, .. } => {
            if options
                .as_ref()
                .is_some_and(|opts| opts.format.as_deref() == Some("password"))
                && let Some(key) = parse_property_scope(scope)
                && matches!(
                    properties.get(key),
                    Some(ScriptPropertySchema::String { .. })
                )
            {
                secrets.insert(key.to_owned());
            }
        }
    }
}

fn validate_property_schema(
    key: &str,
    prop: &ScriptPropertySchema,
) -> Result<(), ScriptManifestValidationError> {
    match prop {
        ScriptPropertySchema::Boolean {
            title, description, ..
        } => {
            if let Some(t) = title {
                check_field_text(key, "title", t, true, MAX_FIELD_LABEL_LEN)?;
            }
            if let Some(d) = description {
                check_field_text(key, "description", d, false, MAX_FIELD_DESCRIPTION_LEN)?;
            }
        }
        ScriptPropertySchema::String {
            title,
            description,
            format,
            pattern,
            min_length,
            max_length,
            enum_values,
            one_of,
            ..
        } => {
            if let Some(t) = title {
                check_field_text(key, "title", t, true, MAX_FIELD_LABEL_LEN)?;
            }
            if let Some(d) = description {
                check_field_text(key, "description", d, false, MAX_FIELD_DESCRIPTION_LEN)?;
            }
            if let Some(fmt) = format
                && fmt != "password"
            {
                return Err(ScriptManifestValidationError::UnsupportedFormat {
                    key: key.to_owned(),
                    format: fmt.clone(),
                });
            }
            if let (Some(min_l), Some(max_l)) = (min_length, max_length)
                && min_l > max_l
            {
                return Err(ScriptManifestValidationError::InvalidLengthBounds {
                    key: key.to_owned(),
                    min: *min_l,
                    max: *max_l,
                });
            }
            let compiled_regex = if let Some(pat) = pattern {
                Some(validate_pattern_attr(key, "pattern", pat)?)
            } else {
                None
            };
            validate_enum_or_one_of(key, enum_values.as_ref(), one_of.as_ref())?;

            if let Some(default_val) = prop.default_json_value() {
                validate_single_property_value(key, prop, &default_val, compiled_regex.as_ref())
                    .map_err(|err| ScriptManifestValidationError::InvalidDefaultValue {
                        key: key.to_owned(),
                        reason: err.to_string(),
                    })?;
            }
            return Ok(());
        }
        ScriptPropertySchema::Number {
            title,
            description,
            default,
            minimum,
            maximum,
            multiple_of,
        } => {
            if let Some(t) = title {
                check_field_text(key, "title", t, true, MAX_FIELD_LABEL_LEN)?;
            }
            if let Some(d) = description {
                check_field_text(key, "description", d, false, MAX_FIELD_DESCRIPTION_LEN)?;
            }
            for (attr, val) in [
                ("minimum", *minimum),
                ("maximum", *maximum),
                ("multipleOf", *multiple_of),
                ("default", *default),
            ] {
                if let Some(v) = val
                    && !v.is_finite()
                {
                    return Err(ScriptManifestValidationError::InvalidNumberConstraint {
                        key: key.to_owned(),
                        reason: format!("{attr} must be a finite number"),
                    });
                }
            }
            if let Some(s) = multiple_of
                && *s <= 0.0
            {
                return Err(ScriptManifestValidationError::InvalidNumberConstraint {
                    key: key.to_owned(),
                    reason: "multipleOf must be greater than 0".to_owned(),
                });
            }
            if let (Some(min_v), Some(max_v)) = (minimum, maximum)
                && min_v > max_v
            {
                return Err(ScriptManifestValidationError::InvalidNumberConstraint {
                    key: key.to_owned(),
                    reason: format!("minimum ({min_v}) cannot be greater than maximum ({max_v})"),
                });
            }
        }
        ScriptPropertySchema::Integer {
            title,
            description,
            minimum,
            maximum,
            multiple_of,
            ..
        } => {
            if let Some(t) = title {
                check_field_text(key, "title", t, true, MAX_FIELD_LABEL_LEN)?;
            }
            if let Some(d) = description {
                check_field_text(key, "description", d, false, MAX_FIELD_DESCRIPTION_LEN)?;
            }
            if let Some(s) = multiple_of
                && *s <= 0
            {
                return Err(ScriptManifestValidationError::InvalidNumberConstraint {
                    key: key.to_owned(),
                    reason: "multipleOf must be greater than 0".to_owned(),
                });
            }
            if let (Some(min_v), Some(max_v)) = (minimum, maximum)
                && min_v > max_v
            {
                return Err(ScriptManifestValidationError::InvalidNumberConstraint {
                    key: key.to_owned(),
                    reason: format!("minimum ({min_v}) cannot be greater than maximum ({max_v})"),
                });
            }
        }
        ScriptPropertySchema::Array {
            title,
            description,
            items,
            min_items,
            max_items,
            ..
        } => {
            if let Some(t) = title {
                check_field_text(key, "title", t, true, MAX_FIELD_LABEL_LEN)?;
            }
            if let Some(d) = description {
                check_field_text(key, "description", d, false, MAX_FIELD_DESCRIPTION_LEN)?;
            }
            if items.schema_type != "string" {
                return Err(ScriptManifestValidationError::UnsupportedArrayItemsType {
                    key: key.to_owned(),
                    found: items.schema_type.clone(),
                });
            }
            if let (Some(min_l), Some(max_l)) = (items.min_length, items.max_length)
                && min_l > max_l
            {
                return Err(ScriptManifestValidationError::InvalidLengthBounds {
                    key: key.to_owned(),
                    min: min_l,
                    max: max_l,
                });
            }
            let item_regex = if let Some(pat) = &items.pattern {
                Some(validate_pattern_attr(key, "items.pattern", pat)?)
            } else {
                None
            };
            validate_enum_or_one_of(key, items.enum_values.as_ref(), items.one_of.as_ref())?;

            if let Some(max_i) = max_items
                && (*max_i == 0 || *max_i > MAX_STRING_LIST_ITEMS_CAP)
            {
                return Err(ScriptManifestValidationError::InvalidArrayBounds {
                    key: key.to_owned(),
                    reason: format!(
                        "maxItems ({max_i}) must be between 1 and {MAX_STRING_LIST_ITEMS_CAP}"
                    ),
                });
            }
            if let Some(min_i) = min_items
                && *min_i > MAX_STRING_LIST_ITEMS_CAP
            {
                return Err(ScriptManifestValidationError::InvalidArrayBounds {
                    key: key.to_owned(),
                    reason: format!("minItems ({min_i}) cannot exceed {MAX_STRING_LIST_ITEMS_CAP}"),
                });
            }
            if let (Some(min_i), Some(max_i)) = (min_items, max_items)
                && min_i > max_i
            {
                return Err(ScriptManifestValidationError::InvalidArrayBounds {
                    key: key.to_owned(),
                    reason: format!("minItems ({min_i}) cannot be greater than maxItems ({max_i})"),
                });
            }

            if let Some(default_val) = prop.default_json_value() {
                validate_single_property_value(key, prop, &default_val, item_regex.as_ref())
                    .map_err(|err| ScriptManifestValidationError::InvalidDefaultValue {
                        key: key.to_owned(),
                        reason: err.to_string(),
                    })?;
            }
            return Ok(());
        }
    }

    if let Some(default_val) = prop.default_json_value() {
        validate_single_property_value(key, prop, &default_val, None).map_err(|err| {
            ScriptManifestValidationError::InvalidDefaultValue {
                key: key.to_owned(),
                reason: err.to_string(),
            }
        })?;
    }

    Ok(())
}

fn validate_ui_rule(
    owner_property_key: Option<&str>,
    rule: &UiRule,
    properties: &IndexMap<String, ScriptPropertySchema>,
) -> Result<(), ScriptManifestValidationError> {
    let Some(target_key) = parse_property_scope(&rule.condition.scope) else {
        return Err(ScriptManifestValidationError::InvalidUiScope {
            scope: rule.condition.scope.clone(),
        });
    };
    let Some(target_prop) = properties.get(target_key) else {
        return Err(ScriptManifestValidationError::InvalidUiScope {
            scope: rule.condition.scope.clone(),
        });
    };
    if owner_property_key == Some(target_key) {
        return Err(ScriptManifestValidationError::SelfReferencingRule {
            key: target_key.to_owned(),
        });
    }

    match (
        &rule.condition.schema.const_value,
        &rule.condition.schema.enum_values,
    ) {
        (Some(expected), None) => {
            condition_literal_compatible_with_property(target_key, target_prop, expected)
                .map_err(|reason| ScriptManifestValidationError::InvalidRuleCondition { reason })?;
        }
        (None, Some(candidates)) => {
            if candidates.is_empty() || candidates.len() > MAX_CONDITION_VALUES {
                return Err(ScriptManifestValidationError::InvalidRuleCondition {
                    reason: format!(
                        "condition.schema.enum must contain between 1 and {MAX_CONDITION_VALUES} values"
                    ),
                });
            }
            for item in candidates {
                condition_literal_compatible_with_property(target_key, target_prop, item).map_err(
                    |reason| ScriptManifestValidationError::InvalidRuleCondition { reason },
                )?;
            }
        }
        (Some(_), Some(_)) => {
            return Err(ScriptManifestValidationError::InvalidRuleCondition {
                reason: "condition.schema cannot specify both `const` and `enum`".to_owned(),
            });
        }
        (None, None) => {
            return Err(ScriptManifestValidationError::InvalidRuleCondition {
                reason: "condition.schema must specify either `const` or `enum`".to_owned(),
            });
        }
    }

    Ok(())
}

fn validate_ui_element(
    element: &UiSchemaElement,
    depth: usize,
    total_elements: &mut usize,
    seen_controls: &mut BTreeSet<String>,
    properties: &IndexMap<String, ScriptPropertySchema>,
) -> Result<(), ScriptManifestValidationError> {
    if depth > MAX_UI_SCHEMA_DEPTH {
        return Err(ScriptManifestValidationError::UiSchemaTooDeep {
            max: MAX_UI_SCHEMA_DEPTH as u32,
        });
    }
    *total_elements += 1;
    if *total_elements > MAX_UI_SCHEMA_ELEMENTS {
        return Err(ScriptManifestValidationError::UiSchemaTooManyElements {
            max: MAX_UI_SCHEMA_ELEMENTS as u32,
        });
    }

    match element {
        UiSchemaElement::VerticalLayout { elements, rule }
        | UiSchemaElement::HorizontalLayout { elements, rule } => {
            if let Some(r) = rule {
                validate_ui_rule(None, r, properties)?;
            }
            for child in elements {
                validate_ui_element(child, depth + 1, total_elements, seen_controls, properties)?;
            }
        }
        UiSchemaElement::Group {
            label,
            description,
            elements,
            rule,
        } => {
            check_field_text("uiSchema.Group", "label", label, true, MAX_FIELD_GROUP_LEN)?;
            if let Some(desc) = description {
                check_field_text(
                    "uiSchema.Group",
                    "description",
                    desc,
                    false,
                    MAX_FIELD_DESCRIPTION_LEN,
                )?;
            }
            if let Some(r) = rule {
                validate_ui_rule(None, r, properties)?;
            }
            for child in elements {
                validate_ui_element(child, depth + 1, total_elements, seen_controls, properties)?;
            }
        }
        UiSchemaElement::Control {
            scope,
            label,
            description,
            options,
            rule,
        } => {
            let Some(key) = parse_property_scope(scope) else {
                return Err(ScriptManifestValidationError::InvalidUiScope {
                    scope: scope.clone(),
                });
            };
            if !properties.contains_key(key) {
                return Err(ScriptManifestValidationError::InvalidUiScope {
                    scope: scope.clone(),
                });
            }
            if !seen_controls.insert(key.to_owned()) {
                return Err(ScriptManifestValidationError::DuplicateControlScope {
                    key: key.to_owned(),
                });
            }
            if let Some(lbl) = label {
                check_field_text(key, "uiSchema.label", lbl, true, MAX_FIELD_LABEL_LEN)?;
            }
            if let Some(desc) = description {
                check_field_text(
                    key,
                    "uiSchema.description",
                    desc,
                    false,
                    MAX_FIELD_DESCRIPTION_LEN,
                )?;
            }
            if let Some(opts) = options {
                if let Some(ph) = &opts.placeholder {
                    check_field_text(
                        key,
                        "uiSchema.options.placeholder",
                        ph,
                        false,
                        MAX_FIELD_PLACEHOLDER_LEN,
                    )?;
                }
                if let Some(fmt) = &opts.format
                    && fmt != "password"
                {
                    return Err(ScriptManifestValidationError::UnsupportedFormat {
                        key: key.to_owned(),
                        format: fmt.clone(),
                    });
                }
            }
            if let Some(r) = rule {
                validate_ui_rule(Some(key), r, properties)?;
            }
        }
    }

    Ok(())
}

fn validate_single_property_value(
    key: &str,
    prop: &ScriptPropertySchema,
    value: &serde_json::Value,
    precompiled_regex: Option<&regex::Regex>,
) -> Result<(), ScriptOptionsValidationError> {
    match prop {
        ScriptPropertySchema::Boolean { .. } => {
            if !value.is_boolean() {
                return Err(ScriptOptionsValidationError::InvalidType {
                    key: key.to_owned(),
                    expected: "boolean".to_owned(),
                });
            }
        }
        ScriptPropertySchema::String {
            pattern,
            min_length,
            max_length,
            ..
        } => {
            let Some(text) = value.as_str() else {
                return Err(ScriptOptionsValidationError::InvalidType {
                    key: key.to_owned(),
                    expected: "string".to_owned(),
                });
            };
            let char_len = text.chars().count() as u32;
            if let Some(min_l) = min_length
                && char_len < *min_l
            {
                return Err(ScriptOptionsValidationError::StringTooShort {
                    key: key.to_owned(),
                    len: char_len,
                    min: *min_l,
                });
            }
            if let Some(max_l) = max_length
                && char_len > *max_l
            {
                return Err(ScriptOptionsValidationError::StringTooLong {
                    key: key.to_owned(),
                    len: char_len,
                    max: *max_l,
                });
            }
            if let Some(pat) = pattern {
                let matched = if let Some(re) = precompiled_regex {
                    re.is_match(text)
                } else {
                    compile_option_regex(pat).is_ok_and(|re| re.is_match(text))
                };
                if !matched {
                    return Err(ScriptOptionsValidationError::PatternMismatch {
                        key: key.to_owned(),
                        pattern: pat.clone(),
                    });
                }
            }
            if let Some(choices) = prop.allowed_string_choices()
                && !choices.contains(&text)
            {
                return Err(ScriptOptionsValidationError::InvalidChoice {
                    key: key.to_owned(),
                    value: text.to_owned(),
                });
            }
        }
        ScriptPropertySchema::Number {
            minimum,
            maximum,
            multiple_of,
            ..
        } => {
            let Some(num) = value.as_f64() else {
                return Err(ScriptOptionsValidationError::InvalidType {
                    key: key.to_owned(),
                    expected: "number".to_owned(),
                });
            };
            if !num.is_finite() {
                return Err(ScriptOptionsValidationError::InvalidType {
                    key: key.to_owned(),
                    expected: "number".to_owned(),
                });
            }
            if let Some(min_v) = minimum
                && num < *min_v
            {
                return Err(ScriptOptionsValidationError::NumberOutOfRange {
                    key: key.to_owned(),
                    value: num,
                    min: *minimum,
                    max: *maximum,
                });
            }
            if let Some(max_v) = maximum
                && num > *max_v
            {
                return Err(ScriptOptionsValidationError::NumberOutOfRange {
                    key: key.to_owned(),
                    value: num,
                    min: *minimum,
                    max: *maximum,
                });
            }
            if let Some(step) = multiple_of
                && *step > 0.0
                && !is_multiple_of_f64(num, *step)
            {
                return Err(ScriptOptionsValidationError::NotMultipleOf {
                    key: key.to_owned(),
                    value: num,
                    multiple_of: *step,
                });
            }
        }
        ScriptPropertySchema::Integer {
            minimum,
            maximum,
            multiple_of,
            ..
        } => {
            if !value.is_number() {
                return Err(ScriptOptionsValidationError::InvalidType {
                    key: key.to_owned(),
                    expected: "integer".to_owned(),
                });
            }
            let int_val = if let Some(i) = value.as_i64() {
                i
            } else if let Some(u) = value.as_u64() {
                i64::try_from(u).map_err(|_| ScriptOptionsValidationError::NumberOutOfRange {
                    key: key.to_owned(),
                    value: u as f64,
                    min: minimum.map(|m| m as f64),
                    max: maximum.map(|m| m as f64),
                })?
            } else if let Some(f) = value.as_f64() {
                if !f.is_finite()
                    || f.fract() != 0.0
                    || f < (i64::MIN as f64)
                    || f > (i64::MAX as f64)
                {
                    return Err(ScriptOptionsValidationError::ExpectedInteger {
                        key: key.to_owned(),
                    });
                }
                f as i64
            } else {
                return Err(ScriptOptionsValidationError::ExpectedInteger {
                    key: key.to_owned(),
                });
            };

            if let Some(min_v) = minimum
                && int_val < *min_v
            {
                return Err(ScriptOptionsValidationError::NumberOutOfRange {
                    key: key.to_owned(),
                    value: int_val as f64,
                    min: minimum.map(|m| m as f64),
                    max: maximum.map(|m| m as f64),
                });
            }
            if let Some(max_v) = maximum
                && int_val > *max_v
            {
                return Err(ScriptOptionsValidationError::NumberOutOfRange {
                    key: key.to_owned(),
                    value: int_val as f64,
                    min: minimum.map(|m| m as f64),
                    max: maximum.map(|m| m as f64),
                });
            }
            if let Some(step) = multiple_of
                && *step > 0
                && int_val % *step != 0
            {
                return Err(ScriptOptionsValidationError::NotMultipleOf {
                    key: key.to_owned(),
                    value: int_val as f64,
                    multiple_of: *step as f64,
                });
            }
        }
        ScriptPropertySchema::Array {
            items,
            min_items,
            max_items,
            unique_items,
            ..
        } => {
            let Some(arr) = value.as_array() else {
                return Err(ScriptOptionsValidationError::InvalidType {
                    key: key.to_owned(),
                    expected: "array".to_owned(),
                });
            };
            let cap = max_items.unwrap_or(MAX_STRING_LIST_ITEMS_CAP);
            if arr.len() > cap as usize {
                return Err(ScriptOptionsValidationError::TooManyItems {
                    key: key.to_owned(),
                    len: arr.len() as u32,
                    max: cap,
                });
            }
            if let Some(min_i) = min_items
                && (arr.len() as u32) < *min_i
            {
                return Err(ScriptOptionsValidationError::TooFewItems {
                    key: key.to_owned(),
                    len: arr.len() as u32,
                    min: *min_i,
                });
            }

            let allowed_choices = items.allowed_choice_values();
            let enforce_unique = *unique_items || allowed_choices.is_some();
            let mut seen = BTreeSet::new();

            for (idx, elem) in arr.iter().enumerate() {
                let Some(s) = elem.as_str() else {
                    return Err(ScriptOptionsValidationError::InvalidListElement {
                        key: key.to_owned(),
                        index: idx as u32,
                        reason: "expected string".to_owned(),
                    });
                };
                let char_len = s.chars().count() as u32;
                if let Some(min_l) = items.min_length
                    && char_len < min_l
                {
                    return Err(ScriptOptionsValidationError::InvalidListElement {
                        key: key.to_owned(),
                        index: idx as u32,
                        reason: format!("length {char_len} is shorter than minLength {min_l}"),
                    });
                }
                if let Some(max_l) = items.max_length
                    && char_len > max_l
                {
                    return Err(ScriptOptionsValidationError::InvalidListElement {
                        key: key.to_owned(),
                        index: idx as u32,
                        reason: format!("length {char_len} exceeds maxLength {max_l}"),
                    });
                }
                if let Some(pat) = &items.pattern {
                    let matched = if let Some(re) = precompiled_regex {
                        re.is_match(s)
                    } else {
                        compile_option_regex(pat).is_ok_and(|re| re.is_match(s))
                    };
                    if !matched {
                        return Err(ScriptOptionsValidationError::InvalidListElement {
                            key: key.to_owned(),
                            index: idx as u32,
                            reason: format!("does not match pattern '{pat}'"),
                        });
                    }
                }
                if let Some(choices) = &allowed_choices
                    && !choices.contains(&s)
                {
                    return Err(ScriptOptionsValidationError::InvalidChoice {
                        key: key.to_owned(),
                        value: s.to_owned(),
                    });
                }
                if enforce_unique && !seen.insert(s) {
                    return Err(ScriptOptionsValidationError::DuplicateArrayItem {
                        key: key.to_owned(),
                        value: s.to_owned(),
                    });
                }
            }
        }
    }

    Ok(())
}

/// Strictly validates user-supplied `values` against `manifest.schema`:
/// checks total serialized JSON size (`<= 64 KiB`), rejects unknown keys,
/// enforces `schema.required` (satisfied by either a supplied non-null value or
/// a declared property `default`), and validates every value's JSON Schema constraints.
pub fn validate_script_options(
    manifest: &ScriptManifest,
    values: &BTreeMap<String, serde_json::Value>,
) -> Result<(), ScriptOptionsValidationError> {
    let serialized = serde_json::to_vec(values).unwrap_or_default();
    if serialized.len() > MAX_OPTIONS_JSON_BYTES {
        return Err(ScriptOptionsValidationError::PayloadTooLarge {
            size_bytes: serialized.len() as u32,
            max_bytes: MAX_OPTIONS_JSON_BYTES as u32,
        });
    }

    for key in values.keys() {
        if !manifest.schema.properties.contains_key(key) {
            return Err(ScriptOptionsValidationError::UnknownOption { key: key.clone() });
        }
    }

    let required_set: BTreeSet<&str> = manifest
        .schema
        .required
        .iter()
        .map(String::as_str)
        .collect();

    for (key, prop) in &manifest.schema.properties {
        match values.get(key) {
            Some(serde_json::Value::Null) | None => {
                if required_set.contains(key.as_str()) && prop.default_json_value().is_none() {
                    return Err(ScriptOptionsValidationError::MissingRequired { key: key.clone() });
                }
            }
            Some(val) => {
                if required_set.contains(key.as_str())
                    && matches!(prop, ScriptPropertySchema::String { .. })
                    && val.as_str().is_some_and(str::is_empty)
                {
                    return Err(ScriptOptionsValidationError::MissingRequired { key: key.clone() });
                }
                validate_single_property_value(key, prop, val, None)?;
            }
        }
    }

    Ok(())
}

fn normalize_valid_option_value(
    prop: &ScriptPropertySchema,
    val: &serde_json::Value,
) -> serde_json::Value {
    if let ScriptPropertySchema::Integer { .. } = prop
        && let Some(f) = val.as_f64()
        && f.is_finite()
        && f.fract() == 0.0
        && f >= (i64::MIN as f64)
        && f <= (i64::MAX as f64)
    {
        return serde_json::Value::Number((f as i64).into());
    }
    val.clone()
}

/// Resolves the final effective options object passed to `ctx.options` by merging
/// declared property `default`s with valid entries from `saved`.
///
/// Upgrade-safe: if a script evolves and a previously saved key was removed or its
/// stored value no longer satisfies the updated property schema, the invalid saved
/// entry is ignored and falls back to the property's `default` (if any) without failing
/// runtime profile builds.
#[must_use]
pub fn resolve_script_options(
    manifest: &ScriptManifest,
    saved: &BTreeMap<String, serde_json::Value>,
) -> BTreeMap<String, serde_json::Value> {
    let mut resolved = BTreeMap::new();

    for (key, prop) in &manifest.schema.properties {
        if let Some(saved_val) = saved.get(key)
            && !saved_val.is_null()
            && validate_single_property_value(key, prop, saved_val, None).is_ok()
        {
            resolved.insert(key.clone(), normalize_valid_option_value(prop, saved_val));
            continue;
        }

        if let Some(default_val) = prop.default_json_value()
            && validate_single_property_value(key, prop, &default_val, None).is_ok()
        {
            resolved.insert(key.clone(), default_val);
        }
    }

    resolved
}

/// Returns a copy of `values` with every secret property (`format: "password"`,
/// `writeOnly: true`, or `uiSchema` `options.format: "password"`) replaced by
/// [`REDACTED_SECRET_PLACEHOLDER`] so logs and diagnostics never leak plaintext credentials.
#[must_use]
pub fn redact_secret_options(
    manifest: &ScriptManifest,
    values: &BTreeMap<String, serde_json::Value>,
) -> BTreeMap<String, serde_json::Value> {
    let secret_keys = manifest.secret_property_keys();

    values
        .iter()
        .map(|(k, v)| {
            if secret_keys.contains(k) {
                (
                    k.clone(),
                    serde_json::Value::String(REDACTED_SECRET_PLACEHOLDER.to_owned()),
                )
            } else {
                (k.clone(), v.clone())
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample_manifest() -> ScriptManifest {
        serde_json::from_value(json!({
            "meta": {
                "name": "Smart Policy",
                "version": "1.0.0",
                "description": "Declarative routing options",
                "author": "Clash Nyanpasu"
            },
            "schema": {
                "$schema": "https://json-schema.org/draft/2020-12/schema",
                "type": "object",
                "properties": {
                    "enableSmart": {
                        "type": "boolean",
                        "title": "Enable Smart Routing",
                        "default": true
                    },
                    "mode": {
                        "type": "string",
                        "title": "Routing Mode",
                        "default": "balanced",
                        "oneOf": [
                            { "const": "balanced", "title": "Balanced", "description": "Default mode" },
                            { "const": "strict", "title": "Strict" }
                        ]
                    },
                    "apiToken": {
                        "type": "string",
                        "title": "API Token",
                        "format": "password",
                        "minLength": 6,
                        "maxLength": 64,
                        "pattern": "^tok_[a-zA-Z0-9]+$"
                    },
                    "timeoutSec": {
                        "type": "integer",
                        "title": "Timeout (s)",
                        "default": 15,
                        "minimum": 1,
                        "maximum": 120,
                        "multipleOf": 5
                    },
                    "multiplier": {
                        "type": "number",
                        "title": "Max Multiplier",
                        "default": 1.5,
                        "minimum": 0.5,
                        "maximum": 10.0,
                        "multipleOf": 0.5
                    },
                    "regions": {
                        "type": "array",
                        "title": "Regions",
                        "uniqueItems": true,
                        "default": ["hk", "jp"],
                        "items": {
                            "type": "string",
                            "oneOf": [
                                { "const": "hk", "title": "Hong Kong" },
                                { "const": "jp", "title": "Japan" },
                                { "const": "sg", "title": "Singapore" }
                            ]
                        }
                    },
                    "customDomains": {
                        "type": "array",
                        "title": "Custom Domains",
                        "default": ["example.com"],
                        "maxItems": 4,
                        "items": {
                            "type": "string",
                            "minLength": 3
                        }
                    }
                }
            },
            "uiSchema": {
                "type": "VerticalLayout",
                "elements": [
                    {
                        "type": "Group",
                        "label": "General",
                        "elements": [
                            { "type": "Control", "scope": "#/properties/enableSmart" },
                            {
                                "type": "Control",
                                "scope": "#/properties/mode",
                                "rule": {
                                    "effect": "SHOW",
                                    "condition": {
                                        "scope": "#/properties/enableSmart",
                                        "schema": { "const": true }
                                    }
                                }
                            },
                            {
                                "type": "Control",
                                "scope": "#/properties/apiToken",
                                "options": { "placeholder": "tok_...", "format": "password" },
                                "rule": {
                                    "effect": "SHOW",
                                    "condition": {
                                        "scope": "#/properties/mode",
                                        "schema": { "enum": ["strict"] }
                                    }
                                }
                            }
                        ]
                    },
                    { "type": "Control", "scope": "#/properties/timeoutSec" },
                    { "type": "Control", "scope": "#/properties/multiplier" },
                    { "type": "Control", "scope": "#/properties/regions" },
                    { "type": "Control", "scope": "#/properties/customDomains" }
                ]
            }
        }))
        .expect("sample manifest JSON must deserialize")
    }

    #[test]
    fn sample_manifest_validates_and_preserves_exact_property_insertion_order() {
        let manifest = sample_manifest();
        manifest.validate().expect("sample manifest must be valid");

        let keys: Vec<&str> = manifest
            .schema
            .properties
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(
            keys,
            vec![
                "enableSmart",
                "mode",
                "apiToken",
                "timeoutSec",
                "multiplier",
                "regions",
                "customDomains",
            ]
        );

        // Wire round-trip keeps exact non-alphabetical key order.
        let wire = serde_json::to_string(&manifest).unwrap();
        let round_trip: ScriptManifest = serde_json::from_str(&wire).unwrap();
        let rt_keys: Vec<&str> = round_trip
            .schema
            .properties
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(rt_keys, keys);
    }

    #[test]
    fn option_key_regex_and_property_cap_are_enforced() {
        assert!(is_valid_option_key("a"));
        assert!(is_valid_option_key("_private_key-1"));
        assert!(is_valid_option_key(&"a".repeat(MAX_OPTION_KEY_LEN)));
        assert!(!is_valid_option_key(""));
        assert!(!is_valid_option_key("1starts_with_digit"));
        assert!(!is_valid_option_key("-starts_with_dash"));
        assert!(!is_valid_option_key("has.dot"));
        assert!(!is_valid_option_key(&"a".repeat(MAX_OPTION_KEY_LEN + 1)));

        let mut properties = IndexMap::new();
        for idx in 0..=MAX_MANIFEST_FIELDS {
            properties.insert(
                format!("field_{idx}"),
                ScriptPropertySchema::Boolean {
                    title: None,
                    description: None,
                    default: None,
                },
            );
        }
        let manifest = ScriptManifest {
            meta: None,
            schema: ScriptJsonSchema {
                properties,
                ..Default::default()
            },
            ui_schema: None,
        };
        assert!(matches!(
            manifest.validate(),
            Err(ScriptManifestValidationError::TooManyFields { .. })
        ));
    }

    #[test]
    fn schema_rejects_invalid_dialects_regex_bounds_choices_and_ui_rules() {
        // Invalid regex pattern
        let bad_regex: ScriptManifest = serde_json::from_value(json!({
            "schema": {
                "type": "object",
                "properties": {
                    "token": { "type": "string", "pattern": "[unclosed(" }
                }
            }
        }))
        .unwrap();
        assert!(matches!(
            bad_regex.validate(),
            Err(ScriptManifestValidationError::InvalidPattern { .. })
        ));

        // Conflicting enum + oneOf
        let both_choices: ScriptManifest = serde_json::from_value(json!({
            "schema": {
                "type": "object",
                "properties": {
                    "mode": {
                        "type": "string",
                        "enum": ["a"],
                        "oneOf": [{ "const": "a", "title": "A" }]
                    }
                }
            }
        }))
        .unwrap();
        assert!(matches!(
            both_choices.validate(),
            Err(ScriptManifestValidationError::ConflictingChoicesKeywords { .. })
        ));

        // Self-referencing uiSchema Control rule
        let self_rule: ScriptManifest = serde_json::from_value(json!({
            "schema": {
                "type": "object",
                "properties": {
                    "flag": { "type": "boolean" }
                }
            },
            "uiSchema": {
                "type": "Control",
                "scope": "#/properties/flag",
                "rule": {
                    "effect": "SHOW",
                    "condition": {
                        "scope": "#/properties/flag",
                        "schema": { "const": true }
                    }
                }
            }
        }))
        .unwrap();
        assert!(matches!(
            self_rule.validate(),
            Err(ScriptManifestValidationError::SelfReferencingRule { .. })
        ));

        // Out-of-range default value
        let bad_default: ScriptManifest = serde_json::from_value(json!({
            "schema": {
                "type": "object",
                "properties": {
                    "port": { "type": "integer", "minimum": 1000, "maximum": 2000, "default": 80 }
                }
            }
        }))
        .unwrap();
        assert!(matches!(
            bad_default.validate(),
            Err(ScriptManifestValidationError::InvalidDefaultValue { .. })
        ));
    }

    #[test]
    fn validate_resolve_and_redact_options_enforce_all_constraints_and_upgrade_safety() {
        let mut manifest = sample_manifest();
        manifest.schema.required = vec!["apiToken".to_owned()];
        manifest.validate().unwrap();

        // Missing required without default fails strict validation
        assert!(matches!(
            validate_script_options(&manifest, &BTreeMap::new()),
            Err(ScriptOptionsValidationError::MissingRequired { key }) if key == "apiToken"
        ));

        // Valid payload passes
        let valid = BTreeMap::from([
            ("apiToken".to_owned(), json!("tok_secret123")),
            ("timeoutSec".to_owned(), json!(30)),
            ("multiplier".to_owned(), json!(2.5)),
            ("regions".to_owned(), json!(["hk", "sg"])),
            ("customDomains".to_owned(), json!(["openai.com"])),
        ]);
        validate_script_options(&manifest, &valid).expect("valid options should pass");

        // Secret redaction masks `apiToken`
        let redacted = redact_secret_options(&manifest, &valid);
        assert_eq!(redacted["apiToken"], json!(REDACTED_SECRET_PLACEHOLDER));
        assert_eq!(redacted["timeoutSec"], json!(30));

        // Upgrade-safe resolution ignores stale/invalid saved values and falls back to defaults
        let stale_saved = BTreeMap::from([
            ("enableSmart".to_owned(), json!("not-a-bool")), // invalid -> falls back to true
            ("mode".to_owned(), json!("strict")),            // valid -> kept
            ("timeoutSec".to_owned(), json!(999)),           // > 120 -> falls back to 15
            ("deletedKey".to_owned(), json!("legacy")),      // unknown -> ignored
        ]);
        let resolved = resolve_script_options(&manifest, &stale_saved);
        assert_eq!(resolved["enableSmart"], json!(true));
        assert_eq!(resolved["mode"], json!("strict"));
        assert_eq!(resolved["timeoutSec"], json!(15));
        assert_eq!(resolved["multiplier"], json!(1.5));
        assert!(!resolved.contains_key("deletedKey"));
        assert!(!resolved.contains_key("apiToken"));

        // 64 KiB payload cap
        let mut huge_manifest = sample_manifest();
        huge_manifest.schema.required.clear();
        huge_manifest.schema.properties.insert(
            "blob".to_owned(),
            ScriptPropertySchema::String {
                title: None,
                description: None,
                default: None,
                format: None,
                write_only: false,
                pattern: None,
                min_length: None,
                max_length: None,
                enum_values: None,
                one_of: None,
            },
        );
        let huge_values = BTreeMap::from([(
            "blob".to_owned(),
            json!("x".repeat(MAX_OPTIONS_JSON_BYTES + 32)),
        )]);
        assert!(matches!(
            validate_script_options(&huge_manifest, &huge_values),
            Err(ScriptOptionsValidationError::PayloadTooLarge { .. })
        ));
    }
}

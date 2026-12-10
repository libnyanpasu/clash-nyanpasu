//! Pure domain model, schema validation, option value validation, default
//! resolution, and secret redaction for declarative `defineTransform` scripts.
//!
//! Kept in the foundation layer (`nyanpasu-config`) with zero runtime engine,
//! database, async, or GUI dependencies so the script runner, core reconciler,
//! RPC commands, and generated TypeScript bindings share one source of truth.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use regex::RegexBuilder;
use serde::{
    Deserialize, Deserializer, Serialize,
    de::{self, MapAccess, Visitor},
};
use snafu::Snafu;
use specta::Type;

/// Maximum ASCII byte length of an option field key (`^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$`).
pub const MAX_OPTION_KEY_LEN: usize = 64;

/// Maximum number of option fields allowed in a single [`ScriptManifest`].
pub const MAX_MANIFEST_FIELDS: usize = 64;

/// Maximum number of selectable choices allowed in a single `select` or `multiselect` field.
pub const MAX_SELECT_CHOICES: usize = 256;

/// Maximum serialized JSON byte size of persisted `ScriptTransform.options` (64 KiB).
pub const MAX_OPTIONS_JSON_BYTES: usize = 64 * 1024;

/// Upper bound on items in a `string_list` option field.
pub const MAX_STRING_LIST_ITEMS_CAP: u32 = 1024;

/// Maximum number of comparison items in a `visible_when.one_of` condition.
pub const MAX_CONDITION_VALUES: usize = 64;

/// Maximum character length of `meta.name`.
pub const MAX_META_NAME_LEN: usize = 128;

/// Maximum character length of `meta.version`.
pub const MAX_META_VERSION_LEN: usize = 64;

/// Maximum character length of `meta.author`.
pub const MAX_META_AUTHOR_LEN: usize = 128;

/// Maximum character length of `meta.description`.
pub const MAX_META_DESCRIPTION_LEN: usize = 1024;

/// Maximum character length of an option `label`.
pub const MAX_FIELD_LABEL_LEN: usize = 128;

/// Maximum character length of an option `group`.
pub const MAX_FIELD_GROUP_LEN: usize = 128;

/// Maximum character length of an option `description`.
pub const MAX_FIELD_DESCRIPTION_LEN: usize = 1024;

/// Maximum character length of an option `placeholder`.
pub const MAX_FIELD_PLACEHOLDER_LEN: usize = 256;

/// Maximum character length of a string validation `pattern` regular expression.
pub const MAX_PATTERN_LEN: usize = 512;

/// Compiled DFA/NFA size limit for user-declared option validation patterns (1 MiB).
const REGEX_COMPILED_SIZE_LIMIT: usize = 1024 * 1024;

/// Maximum character length of a choice `label`.
pub const MAX_CHOICE_LABEL_LEN: usize = 128;

/// Maximum character length of a choice `value`.
pub const MAX_CHOICE_VALUE_LEN: usize = 256;

/// Maximum character length of a choice `description`.
pub const MAX_CHOICE_DESCRIPTION_LEN: usize = 512;

/// Placeholder substituted for `secret: true` option values in logs and diagnostics.
pub const REDACTED_SECRET_PLACEHOLDER: &str = "[REDACTED]";

/// Declarative metadata and option schema extracted from a `defineTransform(...)` script.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Type)]
pub struct ScriptManifest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meta: Option<ScriptTransformMeta>,
    /// Option fields in the exact insertion order declared by the script.
    #[serde(default)]
    pub options: Vec<ScriptOptionField>,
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

/// One declarative configuration field inside [`ScriptManifest::options`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct ScriptOptionField {
    pub key: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(default)]
    pub required: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visible_when: Option<ScriptOptionCondition>,
    #[serde(flatten)]
    pub spec: ScriptOptionFieldSpec,
}

impl ScriptOptionField {
    /// Returns the declared default value converted to JSON, if present.
    #[must_use]
    pub fn default_json_value(&self) -> Option<serde_json::Value> {
        self.spec.default_json_value()
    }

    /// Whether this field stores a sensitive secret string.
    #[must_use]
    pub const fn is_secret(&self) -> bool {
        matches!(
            self.spec,
            ScriptOptionFieldSpec::String { secret: true, .. }
        )
    }
}

/// Pure declarative visibility condition referencing another field in the same manifest.
#[derive(Debug, Clone, PartialEq, Serialize, Type)]
#[serde(untagged)]
pub enum ScriptOptionCondition {
    Equals {
        field: String,
        equals: serde_json::Value,
    },
    OneOf {
        field: String,
        one_of: Vec<serde_json::Value>,
    },
}

impl ScriptOptionCondition {
    /// Returns the referenced sibling option key.
    #[must_use]
    pub fn field(&self) -> &str {
        match self {
            Self::Equals { field, .. } | Self::OneOf { field, .. } => field,
        }
    }

    /// Evaluates whether this condition holds against a map of effective option values.
    #[must_use]
    pub fn matches(&self, effective_values: &BTreeMap<String, serde_json::Value>) -> bool {
        match self {
            Self::Equals { field, equals } => effective_values
                .get(field)
                .is_some_and(|actual| json_values_equal(actual, equals)),
            Self::OneOf { field, one_of } => effective_values
                .get(field)
                .is_some_and(|actual| one_of.iter().any(|item| json_values_equal(actual, item))),
        }
    }
}

impl<'de> Deserialize<'de> for ScriptOptionCondition {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct ConditionVisitor;

        impl<'de> Visitor<'de> for ConditionVisitor {
            type Value = ScriptOptionCondition;

            fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                formatter.write_str(
                    "a declarative condition object with `field` and either `equals` or `one_of`",
                )
            }

            fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
            where
                A: MapAccess<'de>,
            {
                let mut field: Option<String> = None;
                let mut equals: Option<serde_json::Value> = None;
                let mut one_of: Option<Vec<serde_json::Value>> = None;

                while let Some(key) = map.next_key::<String>()? {
                    match key.as_str() {
                        "field" => {
                            if field.is_some() {
                                return Err(de::Error::duplicate_field("field"));
                            }
                            field = Some(map.next_value()?);
                        }
                        "equals" => {
                            if equals.is_some() {
                                return Err(de::Error::duplicate_field("equals"));
                            }
                            equals = Some(map.next_value()?);
                        }
                        "one_of" => {
                            if one_of.is_some() {
                                return Err(de::Error::duplicate_field("one_of"));
                            }
                            one_of = Some(map.next_value()?);
                        }
                        other => {
                            return Err(de::Error::unknown_field(
                                other,
                                &["field", "equals", "one_of"],
                            ));
                        }
                    }
                }

                let field = field.ok_or_else(|| de::Error::missing_field("field"))?;
                match (equals, one_of) {
                    (Some(equals), None) => Ok(ScriptOptionCondition::Equals { field, equals }),
                    (None, Some(one_of)) => Ok(ScriptOptionCondition::OneOf { field, one_of }),
                    (Some(_), Some(_)) => Err(de::Error::custom(
                        "visible_when condition cannot specify both `equals` and `one_of`",
                    )),
                    (None, None) => Err(de::Error::custom(
                        "visible_when condition must specify either `equals` or `one_of`",
                    )),
                }
            }
        }

        deserializer.deserialize_map(ConditionVisitor)
    }
}

/// One selectable choice inside a `select` or `multiselect` option field.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ScriptOptionChoice {
    pub label: String,
    pub value: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

/// Strictly controlled primitive kinds for script option fields.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ScriptOptionFieldSpec {
    Boolean {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<bool>,
    },
    String {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        placeholder: Option<String>,
        #[serde(default)]
        multiline: bool,
        #[serde(default)]
        secret: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pattern: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        min_length: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        max_length: Option<u32>,
    },
    Number {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        min: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        max: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step: Option<f64>,
        #[serde(default)]
        integer: bool,
    },
    Select {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<String>,
        options: Vec<ScriptOptionChoice>,
    },
    #[serde(rename = "multiselect")]
    MultiSelect {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<Vec<String>>,
        options: Vec<ScriptOptionChoice>,
    },
    StringList {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        placeholder: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        max_items: Option<u32>,
    },
}

impl ScriptOptionFieldSpec {
    /// Returns the primitive type tag name used on the wire and in error diagnostics.
    #[must_use]
    pub const fn type_name(&self) -> &'static str {
        match self {
            Self::Boolean { .. } => "boolean",
            Self::String { .. } => "string",
            Self::Number { .. } => "number",
            Self::Select { .. } => "select",
            Self::MultiSelect { .. } => "multiselect",
            Self::StringList { .. } => "string_list",
        }
    }

    /// Converts the field's declared `default` to a [`serde_json::Value`], if present.
    #[must_use]
    pub fn default_json_value(&self) -> Option<serde_json::Value> {
        match self {
            Self::Boolean { default } => default.map(serde_json::Value::Bool),
            Self::String { default, .. } | Self::Select { default, .. } => {
                default.clone().map(serde_json::Value::String)
            }
            Self::Number {
                default, integer, ..
            } => default.and_then(|num| {
                if *integer
                    && num.is_finite()
                    && num.fract() == 0.0
                    && num >= (i64::MIN as f64)
                    && num <= (i64::MAX as f64)
                {
                    Some(serde_json::Value::Number((num as i64).into()))
                } else {
                    serde_json::Number::from_f64(num).map(serde_json::Value::Number)
                }
            }),
            Self::MultiSelect { default, .. } | Self::StringList { default, .. } => {
                default.as_ref().map(|items| {
                    serde_json::Value::Array(
                        items
                            .iter()
                            .cloned()
                            .map(serde_json::Value::String)
                            .collect(),
                    )
                })
            }
        }
    }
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

/// Validation errors detected in a script's `defineTransform` manifest schema.
#[derive(Debug, Clone, PartialEq, Snafu, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ScriptManifestValidationError {
    #[snafu(display("meta.{field} length {len} exceeds maximum of {max} characters"))]
    MetaFieldTooLong { field: String, len: u32, max: u32 },

    #[snafu(display("script manifest declares {count} option fields, exceeding limit of {max}"))]
    TooManyFields { count: u32, max: u32 },

    #[snafu(display(
        "invalid option key '{key}'; keys must match ^[a-zA-Z_][a-zA-Z0-9_-]{{0,63}}$"
    ))]
    InvalidFieldKey { key: String },

    #[snafu(display("duplicate option key '{key}' in script manifest"))]
    DuplicateFieldKey { key: String },

    #[snafu(display("option '{key}' {attribute} cannot be empty"))]
    EmptyTextAttribute { key: String, attribute: String },

    #[snafu(display(
        "option '{key}' {attribute} length {len} exceeds maximum of {max} characters"
    ))]
    TextAttributeTooLong {
        key: String,
        attribute: String,
        len: u32,
        max: u32,
    },

    #[snafu(display(
        "option '{key}' min_length ({min}) cannot be greater than max_length ({max})"
    ))]
    InvalidLengthBounds { key: String, min: u32, max: u32 },

    #[snafu(display("option '{key}' has invalid regex pattern: {reason}"))]
    InvalidPattern { key: String, reason: String },

    #[snafu(display("option '{key}' has non-finite or invalid number constraint: {reason}"))]
    InvalidNumberConstraint { key: String, reason: String },

    #[snafu(display("option '{key}' must declare between 1 and {max} choices (found {count})"))]
    InvalidChoicesCount { key: String, count: u32, max: u32 },

    #[snafu(display("option '{key}' contains duplicate choice value '{value}'"))]
    DuplicateChoiceValue { key: String, value: String },

    #[snafu(display("option '{key}' max_items ({max_items}) must be between 1 and {cap}"))]
    InvalidMaxItems {
        key: String,
        max_items: u32,
        cap: u32,
    },

    #[snafu(display("option '{key}' visible_when cannot reference itself"))]
    SelfReferencingCondition { key: String },

    #[snafu(display("option '{key}' visible_when references unknown option '{referenced_field}'"))]
    UnknownConditionTarget {
        key: String,
        referenced_field: String,
    },

    #[snafu(display("option '{key}' has invalid visible_when condition: {reason}"))]
    InvalidConditionValue { key: String, reason: String },

    #[snafu(display("option '{key}' default value is invalid: {reason}"))]
    InvalidDefaultValue { key: String, reason: String },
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

    #[snafu(display("script option '{key}' length {len} is shorter than min_length {min}"))]
    StringTooShort { key: String, len: u32, min: u32 },

    #[snafu(display("script option '{key}' length {len} exceeds max_length {max}"))]
    StringTooLong { key: String, len: u32, max: u32 },

    #[snafu(display("script option '{key}' does not match required pattern '{pattern}'"))]
    PatternMismatch { key: String, pattern: String },

    #[snafu(display("script option '{key}' value '{value}' is not one of the allowed choices"))]
    InvalidChoice { key: String, value: String },

    #[snafu(display("script option '{key}' contains duplicate selected choice '{value}'"))]
    DuplicateSelectedChoice { key: String, value: String },

    #[snafu(display("script option '{key}' element at index {index} must be a string"))]
    InvalidListElement { key: String, index: u32 },

    #[snafu(display("script option '{key}' has {len} items, exceeding max_items {max}"))]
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

fn validate_choices(
    key: &str,
    choices: &[ScriptOptionChoice],
) -> Result<(), ScriptManifestValidationError> {
    if choices.is_empty() || choices.len() > MAX_SELECT_CHOICES {
        return Err(ScriptManifestValidationError::InvalidChoicesCount {
            key: key.to_owned(),
            count: choices.len() as u32,
            max: MAX_SELECT_CHOICES as u32,
        });
    }
    let mut seen_values = BTreeSet::new();
    for (idx, choice) in choices.iter().enumerate() {
        check_field_text(
            key,
            &format!("options[{idx}].label"),
            &choice.label,
            true,
            MAX_CHOICE_LABEL_LEN,
        )?;
        check_field_text(
            key,
            &format!("options[{idx}].value"),
            &choice.value,
            false,
            MAX_CHOICE_VALUE_LEN,
        )?;
        if let Some(desc) = &choice.description {
            check_field_text(
                key,
                &format!("options[{idx}].description"),
                desc,
                false,
                MAX_CHOICE_DESCRIPTION_LEN,
            )?;
        }
        if !seen_values.insert(choice.value.as_str()) {
            return Err(ScriptManifestValidationError::DuplicateChoiceValue {
                key: key.to_owned(),
                value: choice.value.clone(),
            });
        }
    }
    Ok(())
}

fn json_values_equal(left: &serde_json::Value, right: &serde_json::Value) -> bool {
    match (left, right) {
        (serde_json::Value::Number(a), serde_json::Value::Number(b)) => a.as_f64() == b.as_f64(),
        _ => left == right,
    }
}

fn condition_value_compatible_with_target(
    target: &ScriptOptionField,
    value: &serde_json::Value,
) -> Result<(), String> {
    match &target.spec {
        ScriptOptionFieldSpec::Boolean { .. } => {
            if !value.is_boolean() {
                return Err(format!(
                    "referenced field '{}' is boolean, so condition value must be a boolean",
                    target.key
                ));
            }
        }
        ScriptOptionFieldSpec::String { .. } => {
            if !value.is_string() {
                return Err(format!(
                    "referenced field '{}' is string, so condition value must be a string",
                    target.key
                ));
            }
        }
        ScriptOptionFieldSpec::Number { .. } => {
            let Some(num) = value.as_f64() else {
                return Err(format!(
                    "referenced field '{}' is number, so condition value must be a finite number",
                    target.key
                ));
            };
            if !num.is_finite() {
                return Err("condition number value must be finite".to_owned());
            }
        }
        ScriptOptionFieldSpec::Select { options, .. } => {
            let Some(s) = value.as_str() else {
                return Err(format!(
                    "referenced field '{}' is select, so condition value must be a choice string",
                    target.key
                ));
            };
            if !options.iter().any(|choice| choice.value == s) {
                return Err(format!(
                    "condition value '{s}' is not a valid choice of select field '{}'",
                    target.key
                ));
            }
        }
        ScriptOptionFieldSpec::MultiSelect { options, .. } => {
            let Some(arr) = value.as_array() else {
                return Err(format!(
                    "referenced field '{}' is multiselect, so condition value must be a string array",
                    target.key
                ));
            };
            for item in arr {
                let Some(s) = item.as_str() else {
                    return Err(format!(
                        "referenced field '{}' is multiselect, so condition array elements must be strings",
                        target.key
                    ));
                };
                if !options.iter().any(|choice| choice.value == s) {
                    return Err(format!(
                        "condition value '{s}' is not a valid choice of multiselect field '{}'",
                        target.key
                    ));
                }
            }
        }
        ScriptOptionFieldSpec::StringList { .. } => {
            let Some(arr) = value.as_array() else {
                return Err(format!(
                    "referenced field '{}' is string_list, so condition value must be a string array",
                    target.key
                ));
            };
            if !arr.iter().all(serde_json::Value::is_string) {
                return Err(format!(
                    "referenced field '{}' is string_list, so condition array elements must be strings",
                    target.key
                ));
            }
        }
    }
    Ok(())
}

impl ScriptManifest {
    /// Strictly validates all field keys, quotas, bounds, regex patterns,
    /// choice sets, default values, and `visible_when` references.
    pub fn validate(&self) -> Result<(), ScriptManifestValidationError> {
        if let Some(meta) = &self.meta {
            check_meta_text("name", meta.name.as_ref(), MAX_META_NAME_LEN)?;
            check_meta_text("version", meta.version.as_ref(), MAX_META_VERSION_LEN)?;
            check_meta_text(
                "description",
                meta.description.as_ref(),
                MAX_META_DESCRIPTION_LEN,
            )?;
            check_meta_text("author", meta.author.as_ref(), MAX_META_AUTHOR_LEN)?;
        }

        if self.options.len() > MAX_MANIFEST_FIELDS {
            return Err(ScriptManifestValidationError::TooManyFields {
                count: self.options.len() as u32,
                max: MAX_MANIFEST_FIELDS as u32,
            });
        }

        let mut fields_by_key: HashMap<&str, &ScriptOptionField> =
            HashMap::with_capacity(self.options.len());

        for field in &self.options {
            if !is_valid_option_key(&field.key) {
                return Err(ScriptManifestValidationError::InvalidFieldKey {
                    key: field.key.clone(),
                });
            }
            if fields_by_key.insert(field.key.as_str(), field).is_some() {
                return Err(ScriptManifestValidationError::DuplicateFieldKey {
                    key: field.key.clone(),
                });
            }

            check_field_text(&field.key, "label", &field.label, true, MAX_FIELD_LABEL_LEN)?;
            if let Some(desc) = &field.description {
                check_field_text(
                    &field.key,
                    "description",
                    desc,
                    false,
                    MAX_FIELD_DESCRIPTION_LEN,
                )?;
            }
            if let Some(group) = &field.group {
                check_field_text(&field.key, "group", group, true, MAX_FIELD_GROUP_LEN)?;
            }

            let mut precompiled_regex = None;

            match &field.spec {
                ScriptOptionFieldSpec::Boolean { .. } => {}
                ScriptOptionFieldSpec::String {
                    placeholder,
                    pattern,
                    min_length,
                    max_length,
                    ..
                } => {
                    if let Some(ph) = placeholder {
                        check_field_text(
                            &field.key,
                            "placeholder",
                            ph,
                            false,
                            MAX_FIELD_PLACEHOLDER_LEN,
                        )?;
                    }
                    if let (Some(min), Some(max)) = (min_length, max_length)
                        && min > max
                    {
                        return Err(ScriptManifestValidationError::InvalidLengthBounds {
                            key: field.key.clone(),
                            min: *min,
                            max: *max,
                        });
                    }
                    if let Some(pat) = pattern {
                        if pat.is_empty() {
                            return Err(ScriptManifestValidationError::EmptyTextAttribute {
                                key: field.key.clone(),
                                attribute: "pattern".to_owned(),
                            });
                        }
                        check_field_text(&field.key, "pattern", pat, false, MAX_PATTERN_LEN)?;
                        let regex = compile_option_regex(pat).map_err(|reason| {
                            ScriptManifestValidationError::InvalidPattern {
                                key: field.key.clone(),
                                reason,
                            }
                        })?;
                        precompiled_regex = Some(regex);
                    }
                }
                ScriptOptionFieldSpec::Number {
                    default,
                    min,
                    max,
                    step,
                    integer,
                } => {
                    if let Some(def) = default
                        && !def.is_finite()
                    {
                        return Err(ScriptManifestValidationError::InvalidDefaultValue {
                            key: field.key.clone(),
                            reason: "default number must be finite".to_owned(),
                        });
                    }
                    for (attr, bound) in [("min", *min), ("max", *max), ("step", *step)] {
                        if let Some(val) = bound
                            && !val.is_finite()
                        {
                            return Err(ScriptManifestValidationError::InvalidNumberConstraint {
                                key: field.key.clone(),
                                reason: format!("{attr} must be a finite number"),
                            });
                        }
                    }
                    if let Some(s) = step {
                        if *s <= 0.0 {
                            return Err(ScriptManifestValidationError::InvalidNumberConstraint {
                                key: field.key.clone(),
                                reason: "step must be greater than 0".to_owned(),
                            });
                        }
                        if *integer && s.fract() != 0.0 {
                            return Err(ScriptManifestValidationError::InvalidNumberConstraint {
                                key: field.key.clone(),
                                reason: "integer number field cannot declare a fractional step"
                                    .to_owned(),
                            });
                        }
                    }
                    if *integer {
                        for (attr, bound) in [("min", *min), ("max", *max)] {
                            if let Some(val) = bound
                                && val.fract() != 0.0
                            {
                                return Err(
                                    ScriptManifestValidationError::InvalidNumberConstraint {
                                        key: field.key.clone(),
                                        reason: format!(
                                            "integer number field cannot declare a fractional {attr}"
                                        ),
                                    },
                                );
                            }
                        }
                    }
                    if let (Some(min_v), Some(max_v)) = (min, max)
                        && min_v > max_v
                    {
                        return Err(ScriptManifestValidationError::InvalidNumberConstraint {
                            key: field.key.clone(),
                            reason: format!("min ({min_v}) cannot be greater than max ({max_v})"),
                        });
                    }
                }
                ScriptOptionFieldSpec::Select { options, .. }
                | ScriptOptionFieldSpec::MultiSelect { options, .. } => {
                    validate_choices(&field.key, options)?;
                }
                ScriptOptionFieldSpec::StringList {
                    placeholder,
                    max_items,
                    ..
                } => {
                    if let Some(ph) = placeholder {
                        check_field_text(
                            &field.key,
                            "placeholder",
                            ph,
                            false,
                            MAX_FIELD_PLACEHOLDER_LEN,
                        )?;
                    }
                    if let Some(max) = max_items
                        && (*max == 0 || *max > MAX_STRING_LIST_ITEMS_CAP)
                    {
                        return Err(ScriptManifestValidationError::InvalidMaxItems {
                            key: field.key.clone(),
                            max_items: *max,
                            cap: MAX_STRING_LIST_ITEMS_CAP,
                        });
                    }
                }
            }

            if let Some(default_value) = field.default_json_value() {
                validate_field_value(
                    field,
                    &default_value,
                    field.required,
                    precompiled_regex.as_ref(),
                )
                .map_err(|err| {
                    ScriptManifestValidationError::InvalidDefaultValue {
                        key: field.key.clone(),
                        reason: err.to_string(),
                    }
                })?;
            }
        }

        // Second pass: validate visible_when cross-field references now that all keys are indexed.
        for field in &self.options {
            let Some(condition) = &field.visible_when else {
                continue;
            };
            let target_key = condition.field();
            if target_key == field.key {
                return Err(ScriptManifestValidationError::SelfReferencingCondition {
                    key: field.key.clone(),
                });
            }
            let Some(target_field) = fields_by_key.get(target_key) else {
                return Err(ScriptManifestValidationError::UnknownConditionTarget {
                    key: field.key.clone(),
                    referenced_field: target_key.to_owned(),
                });
            };
            match condition {
                ScriptOptionCondition::Equals { equals, .. } => {
                    condition_value_compatible_with_target(target_field, equals).map_err(
                        |reason| ScriptManifestValidationError::InvalidConditionValue {
                            key: field.key.clone(),
                            reason,
                        },
                    )?;
                }
                ScriptOptionCondition::OneOf { one_of, .. } => {
                    if one_of.is_empty() || one_of.len() > MAX_CONDITION_VALUES {
                        return Err(ScriptManifestValidationError::InvalidConditionValue {
                            key: field.key.clone(),
                            reason: format!(
                                "one_of must contain between 1 and {MAX_CONDITION_VALUES} values"
                            ),
                        });
                    }
                    for item in one_of {
                        condition_value_compatible_with_target(target_field, item).map_err(
                            |reason| ScriptManifestValidationError::InvalidConditionValue {
                                key: field.key.clone(),
                                reason,
                            },
                        )?;
                    }
                }
            }
        }

        Ok(())
    }
}

fn validate_field_value(
    field: &ScriptOptionField,
    value: &serde_json::Value,
    enforce_required_non_empty: bool,
    precompiled_regex: Option<&regex::Regex>,
) -> Result<(), ScriptOptionsValidationError> {
    match &field.spec {
        ScriptOptionFieldSpec::Boolean { .. } => {
            if !value.is_boolean() {
                return Err(ScriptOptionsValidationError::InvalidType {
                    key: field.key.clone(),
                    expected: "boolean".to_owned(),
                });
            }
        }
        ScriptOptionFieldSpec::String {
            pattern,
            min_length,
            max_length,
            ..
        } => {
            let Some(text) = value.as_str() else {
                return Err(ScriptOptionsValidationError::InvalidType {
                    key: field.key.clone(),
                    expected: "string".to_owned(),
                });
            };
            if enforce_required_non_empty && text.is_empty() {
                return Err(ScriptOptionsValidationError::MissingRequired {
                    key: field.key.clone(),
                });
            }
            let char_len = text.chars().count();
            if let Some(min) = min_length
                && char_len < *min as usize
            {
                return Err(ScriptOptionsValidationError::StringTooShort {
                    key: field.key.clone(),
                    len: char_len as u32,
                    min: *min,
                });
            }
            if let Some(max) = max_length
                && char_len > *max as usize
            {
                return Err(ScriptOptionsValidationError::StringTooLong {
                    key: field.key.clone(),
                    len: char_len as u32,
                    max: *max,
                });
            }
            if let Some(pat) = pattern {
                let matched = match precompiled_regex {
                    Some(regex) => regex.is_match(text),
                    None => compile_option_regex(pat)
                        .map(|regex| regex.is_match(text))
                        .unwrap_or(false),
                };
                if !matched {
                    return Err(ScriptOptionsValidationError::PatternMismatch {
                        key: field.key.clone(),
                        pattern: pat.clone(),
                    });
                }
            }
        }
        ScriptOptionFieldSpec::Number {
            min, max, integer, ..
        } => {
            let Some(num_obj) = value.as_number() else {
                return Err(ScriptOptionsValidationError::InvalidType {
                    key: field.key.clone(),
                    expected: "number".to_owned(),
                });
            };
            let Some(num) = num_obj.as_f64() else {
                return Err(ScriptOptionsValidationError::InvalidType {
                    key: field.key.clone(),
                    expected: "number".to_owned(),
                });
            };
            if !num.is_finite() {
                return Err(ScriptOptionsValidationError::InvalidType {
                    key: field.key.clone(),
                    expected: "number".to_owned(),
                });
            }
            if *integer {
                let is_int = num_obj.is_i64()
                    || num_obj.is_u64()
                    || (num.fract() == 0.0 && num >= (i64::MIN as f64) && num <= (i64::MAX as f64));
                if !is_int {
                    return Err(ScriptOptionsValidationError::ExpectedInteger {
                        key: field.key.clone(),
                    });
                }
            }
            if let Some(min_v) = min
                && num < *min_v
            {
                return Err(ScriptOptionsValidationError::NumberOutOfRange {
                    key: field.key.clone(),
                    value: num,
                    min: *min,
                    max: *max,
                });
            }
            if let Some(max_v) = max
                && num > *max_v
            {
                return Err(ScriptOptionsValidationError::NumberOutOfRange {
                    key: field.key.clone(),
                    value: num,
                    min: *min,
                    max: *max,
                });
            }
        }
        ScriptOptionFieldSpec::Select { options, .. } => {
            let Some(selected) = value.as_str() else {
                return Err(ScriptOptionsValidationError::InvalidType {
                    key: field.key.clone(),
                    expected: "string".to_owned(),
                });
            };
            if !options.iter().any(|choice| choice.value == selected) {
                return Err(ScriptOptionsValidationError::InvalidChoice {
                    key: field.key.clone(),
                    value: selected.to_owned(),
                });
            }
        }
        ScriptOptionFieldSpec::MultiSelect { options, .. } => {
            let Some(items) = value.as_array() else {
                return Err(ScriptOptionsValidationError::InvalidType {
                    key: field.key.clone(),
                    expected: "string[]".to_owned(),
                });
            };
            if enforce_required_non_empty && items.is_empty() {
                return Err(ScriptOptionsValidationError::MissingRequired {
                    key: field.key.clone(),
                });
            }
            let mut seen = BTreeSet::new();
            for (idx, item) in items.iter().enumerate() {
                let Some(choice_val) = item.as_str() else {
                    return Err(ScriptOptionsValidationError::InvalidListElement {
                        key: field.key.clone(),
                        index: idx as u32,
                    });
                };
                if !options.iter().any(|choice| choice.value == choice_val) {
                    return Err(ScriptOptionsValidationError::InvalidChoice {
                        key: field.key.clone(),
                        value: choice_val.to_owned(),
                    });
                }
                if !seen.insert(choice_val) {
                    return Err(ScriptOptionsValidationError::DuplicateSelectedChoice {
                        key: field.key.clone(),
                        value: choice_val.to_owned(),
                    });
                }
            }
        }
        ScriptOptionFieldSpec::StringList { max_items, .. } => {
            let Some(items) = value.as_array() else {
                return Err(ScriptOptionsValidationError::InvalidType {
                    key: field.key.clone(),
                    expected: "string[]".to_owned(),
                });
            };
            if enforce_required_non_empty && items.is_empty() {
                return Err(ScriptOptionsValidationError::MissingRequired {
                    key: field.key.clone(),
                });
            }
            let effective_max = max_items.unwrap_or(MAX_STRING_LIST_ITEMS_CAP);
            if items.len() > effective_max as usize {
                return Err(ScriptOptionsValidationError::TooManyItems {
                    key: field.key.clone(),
                    len: items.len() as u32,
                    max: effective_max,
                });
            }
            for (idx, item) in items.iter().enumerate() {
                if !item.is_string() {
                    return Err(ScriptOptionsValidationError::InvalidListElement {
                        key: field.key.clone(),
                        index: idx as u32,
                    });
                }
            }
        }
    }
    Ok(())
}

/// Strictly validates `values` against `manifest` (unknown keys, serialized byte
/// budget, types, constraints, `required`, and `visible_when`).
pub fn validate_script_options(
    manifest: &ScriptManifest,
    values: &BTreeMap<String, serde_json::Value>,
) -> Result<(), ScriptOptionsValidationError> {
    let serialized =
        serde_json::to_vec(values).map_err(|_| ScriptOptionsValidationError::PayloadTooLarge {
            size_bytes: u32::MAX,
            max_bytes: MAX_OPTIONS_JSON_BYTES as u32,
        })?;
    if serialized.len() > MAX_OPTIONS_JSON_BYTES {
        return Err(ScriptOptionsValidationError::PayloadTooLarge {
            size_bytes: serialized.len().min(u32::MAX as usize) as u32,
            max_bytes: MAX_OPTIONS_JSON_BYTES as u32,
        });
    }

    let known_keys: BTreeSet<&str> = manifest
        .options
        .iter()
        .map(|field| field.key.as_str())
        .collect();
    for key in values.keys() {
        if !known_keys.contains(key.as_str()) {
            return Err(ScriptOptionsValidationError::UnknownOption { key: key.clone() });
        }
    }

    let mut visibility_context = BTreeMap::new();
    for field in &manifest.options {
        if let Some(value) = values.get(&field.key) {
            visibility_context.insert(field.key.clone(), value.clone());
        } else if let Some(default_val) = field.default_json_value() {
            visibility_context.insert(field.key.clone(), default_val);
        }
    }

    for field in &manifest.options {
        let is_visible = field
            .visible_when
            .as_ref()
            .is_none_or(|condition| condition.matches(&visibility_context));
        let enforce_required = field.required && is_visible;

        match values.get(&field.key) {
            Some(value) => {
                validate_field_value(field, value, enforce_required, None)?;
            }
            None => {
                if enforce_required {
                    match field.default_json_value() {
                        Some(default_val) => {
                            validate_field_value(field, &default_val, true, None)?;
                        }
                        None => {
                            return Err(ScriptOptionsValidationError::MissingRequired {
                                key: field.key.clone(),
                            });
                        }
                    }
                }
            }
        }
    }

    Ok(())
}

/// Resolves the effective option map passed to `ctx.options` by merging declared
/// field `default`s with valid `saved` values.
///
/// If a script upgrade removed fields or tightened constraints such that an old
/// saved entry is no longer valid, that entry is safely ignored or falls back to
/// the field's declared `default` without failing configuration builds.
#[must_use]
pub fn resolve_script_options(
    manifest: &ScriptManifest,
    saved: &BTreeMap<String, serde_json::Value>,
) -> BTreeMap<String, serde_json::Value> {
    let mut resolved = BTreeMap::new();
    for field in &manifest.options {
        if let Some(saved_value) = saved.get(&field.key)
            && validate_field_value(field, saved_value, field.required, None).is_ok()
        {
            resolved.insert(field.key.clone(), saved_value.clone());
            continue;
        }
        if let Some(default_value) = field.default_json_value()
            && validate_field_value(field, &default_value, field.required, None).is_ok()
        {
            resolved.insert(field.key.clone(), default_value);
        }
    }
    resolved
}

/// Replaces any option value declared with `secret: true` in `manifest` with
/// [`REDACTED_SECRET_PLACEHOLDER`] so logs and diagnostic exports never leak secrets.
#[must_use]
pub fn redact_secret_options(
    manifest: &ScriptManifest,
    values: &BTreeMap<String, serde_json::Value>,
) -> BTreeMap<String, serde_json::Value> {
    let secret_keys: BTreeSet<&str> = manifest
        .options
        .iter()
        .filter(|field| field.is_secret())
        .map(|field| field.key.as_str())
        .collect();

    values
        .iter()
        .map(|(key, value)| {
            let next = if secret_keys.contains(key.as_str()) {
                serde_json::Value::String(REDACTED_SECRET_PLACEHOLDER.to_owned())
            } else {
                value.clone()
            };
            (key.clone(), next)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn bool_field(key: &str, default: Option<bool>) -> ScriptOptionField {
        ScriptOptionField {
            key: key.to_owned(),
            label: format!("Label {key}"),
            description: None,
            group: None,
            required: false,
            visible_when: None,
            spec: ScriptOptionFieldSpec::Boolean { default },
        }
    }

    fn string_field(key: &str, default: Option<&str>) -> ScriptOptionField {
        ScriptOptionField {
            key: key.to_owned(),
            label: format!("Label {key}"),
            description: None,
            group: None,
            required: false,
            visible_when: None,
            spec: ScriptOptionFieldSpec::String {
                default: default.map(str::to_owned),
                placeholder: None,
                multiline: false,
                secret: false,
                pattern: None,
                min_length: None,
                max_length: None,
            },
        }
    }

    fn choice(label: &str, value: &str) -> ScriptOptionChoice {
        ScriptOptionChoice {
            label: label.to_owned(),
            value: value.to_owned(),
            description: None,
        }
    }

    fn sample_manifest() -> ScriptManifest {
        ScriptManifest {
            meta: Some(ScriptTransformMeta {
                name: Some("DNS & Routing Enhancer".to_owned()),
                version: Some("1.2.0".to_owned()),
                description: Some("Declarative DNS and routing options".to_owned()),
                author: Some("Nyanpasu".to_owned()),
            }),
            options: vec![
                bool_field("enable_dns", Some(true)),
                ScriptOptionField {
                    key: "mode".to_owned(),
                    label: "Mode".to_owned(),
                    description: None,
                    group: Some("Routing".to_owned()),
                    required: true,
                    visible_when: None,
                    spec: ScriptOptionFieldSpec::Select {
                        default: Some("auto".to_owned()),
                        options: vec![choice("Auto", "auto"), choice("Custom", "custom")],
                    },
                },
                ScriptOptionField {
                    key: "custom_doh".to_owned(),
                    label: "Custom DoH URL".to_owned(),
                    description: Some("Used only in custom mode".to_owned()),
                    group: Some("Routing".to_owned()),
                    required: true,
                    visible_when: Some(ScriptOptionCondition::Equals {
                        field: "mode".to_owned(),
                        equals: json!("custom"),
                    }),
                    spec: ScriptOptionFieldSpec::String {
                        default: None,
                        placeholder: Some("https://dns.example/dns-query".to_owned()),
                        multiline: false,
                        secret: false,
                        pattern: Some("^https://.+".to_owned()),
                        min_length: Some(10),
                        max_length: Some(128),
                    },
                },
                ScriptOptionField {
                    key: "api_token".to_owned(),
                    label: "API Token".to_owned(),
                    description: None,
                    group: Some("Credentials".to_owned()),
                    required: false,
                    visible_when: None,
                    spec: ScriptOptionFieldSpec::String {
                        default: None,
                        placeholder: None,
                        multiline: false,
                        secret: true,
                        pattern: None,
                        min_length: None,
                        max_length: Some(256),
                    },
                },
                ScriptOptionField {
                    key: "port".to_owned(),
                    label: "Port".to_owned(),
                    description: None,
                    group: None,
                    required: false,
                    visible_when: None,
                    spec: ScriptOptionFieldSpec::Number {
                        default: Some(7890.0),
                        min: Some(1.0),
                        max: Some(65535.0),
                        step: Some(1.0),
                        integer: true,
                    },
                },
                ScriptOptionField {
                    key: "regions".to_owned(),
                    label: "Regions".to_owned(),
                    description: None,
                    group: None,
                    required: false,
                    visible_when: None,
                    spec: ScriptOptionFieldSpec::MultiSelect {
                        default: Some(vec!["hk".to_owned()]),
                        options: vec![
                            choice("Hong Kong", "hk"),
                            choice("Japan", "jp"),
                            choice("United States", "us"),
                        ],
                    },
                },
                ScriptOptionField {
                    key: "bypass_domains".to_owned(),
                    label: "Bypass Domains".to_owned(),
                    description: None,
                    group: None,
                    required: false,
                    visible_when: None,
                    spec: ScriptOptionFieldSpec::StringList {
                        default: Some(vec!["+.lan".to_owned()]),
                        placeholder: Some("+.internal".to_owned()),
                        max_items: Some(8),
                    },
                },
            ],
        }
    }

    #[test]
    fn option_key_regex_rules_enforce_ascii_identifier_and_64_char_bound() {
        assert!(is_valid_option_key("a"));
        assert!(is_valid_option_key("_private_1-2"));
        assert!(is_valid_option_key(&"a".repeat(MAX_OPTION_KEY_LEN)));

        assert!(!is_valid_option_key(""));
        assert!(!is_valid_option_key("1starts_with_digit"));
        assert!(!is_valid_option_key("-starts_with_dash"));
        assert!(!is_valid_option_key("has.dot"));
        assert!(!is_valid_option_key("has space"));
        assert!(!is_valid_option_key("中文"));
        assert!(!is_valid_option_key(&"a".repeat(MAX_OPTION_KEY_LEN + 1)));
    }

    #[test]
    fn valid_manifest_passes_and_preserves_declaration_order() {
        let manifest = sample_manifest();
        manifest
            .validate()
            .expect("sample manifest should be valid");

        let json = serde_json::to_value(&manifest).unwrap();
        let round_trip: ScriptManifest = serde_json::from_value(json).unwrap();
        round_trip.validate().unwrap();
        let keys: Vec<&str> = round_trip
            .options
            .iter()
            .map(|field| field.key.as_str())
            .collect();
        assert_eq!(
            keys,
            vec![
                "enable_dns",
                "mode",
                "custom_doh",
                "api_token",
                "port",
                "regions",
                "bypass_domains",
            ]
        );
    }

    #[test]
    fn manifest_rejects_duplicate_keys_and_exceeding_field_limit() {
        let dup = ScriptManifest {
            meta: None,
            options: vec![bool_field("dup", None), string_field("dup", None)],
        };
        assert_eq!(
            dup.validate(),
            Err(ScriptManifestValidationError::DuplicateFieldKey {
                key: "dup".to_owned()
            })
        );

        let too_many = ScriptManifest {
            meta: None,
            options: (0..=MAX_MANIFEST_FIELDS)
                .map(|i| bool_field(&format!("field_{i}"), None))
                .collect(),
        };
        assert_eq!(
            too_many.validate(),
            Err(ScriptManifestValidationError::TooManyFields {
                count: (MAX_MANIFEST_FIELDS + 1) as u32,
                max: MAX_MANIFEST_FIELDS as u32,
            })
        );
    }

    #[test]
    fn manifest_rejects_excess_choices_empty_choices_and_duplicate_choice_values() {
        let empty_select = ScriptManifest {
            meta: None,
            options: vec![ScriptOptionField {
                key: "sel".to_owned(),
                label: "Select".to_owned(),
                description: None,
                group: None,
                required: false,
                visible_when: None,
                spec: ScriptOptionFieldSpec::Select {
                    default: None,
                    options: vec![],
                },
            }],
        };
        assert!(matches!(
            empty_select.validate(),
            Err(ScriptManifestValidationError::InvalidChoicesCount { count: 0, .. })
        ));

        let too_many_choices = ScriptManifest {
            meta: None,
            options: vec![ScriptOptionField {
                key: "sel".to_owned(),
                label: "Select".to_owned(),
                description: None,
                group: None,
                required: false,
                visible_when: None,
                spec: ScriptOptionFieldSpec::Select {
                    default: None,
                    options: (0..=MAX_SELECT_CHOICES)
                        .map(|i| choice(&format!("Item {i}"), &format!("v_{i}")))
                        .collect(),
                },
            }],
        };
        assert!(matches!(
            too_many_choices.validate(),
            Err(ScriptManifestValidationError::InvalidChoicesCount {
                count: 257,
                max: 256,
                ..
            })
        ));

        let dup_choice = ScriptManifest {
            meta: None,
            options: vec![ScriptOptionField {
                key: "sel".to_owned(),
                label: "Select".to_owned(),
                description: None,
                group: None,
                required: false,
                visible_when: None,
                spec: ScriptOptionFieldSpec::Select {
                    default: None,
                    options: vec![choice("A", "same"), choice("B", "same")],
                },
            }],
        };
        assert_eq!(
            dup_choice.validate(),
            Err(ScriptManifestValidationError::DuplicateChoiceValue {
                key: "sel".to_owned(),
                value: "same".to_owned(),
            })
        );
    }

    #[test]
    fn manifest_precompiles_regex_and_enforces_text_length_caps() {
        let mut bad_regex = string_field("host", None);
        if let ScriptOptionFieldSpec::String { pattern, .. } = &mut bad_regex.spec {
            *pattern = Some("([unclosed".to_owned());
        }
        let manifest = ScriptManifest {
            meta: None,
            options: vec![bad_regex],
        };
        assert!(matches!(
            manifest.validate(),
            Err(ScriptManifestValidationError::InvalidPattern { key, .. }) if key == "host"
        ));

        let long_meta = ScriptManifest {
            meta: Some(ScriptTransformMeta {
                name: Some("x".repeat(MAX_META_NAME_LEN + 1)),
                ..Default::default()
            }),
            options: vec![],
        };
        assert!(matches!(
            long_meta.validate(),
            Err(ScriptManifestValidationError::MetaFieldTooLong { field, .. }) if field == "name"
        ));
    }

    #[test]
    fn manifest_validates_visible_when_references_and_condition_deserialization() {
        let mut self_ref = bool_field("flag", None);
        self_ref.visible_when = Some(ScriptOptionCondition::Equals {
            field: "flag".to_owned(),
            equals: json!(true),
        });
        assert_eq!(
            ScriptManifest {
                meta: None,
                options: vec![self_ref]
            }
            .validate(),
            Err(ScriptManifestValidationError::SelfReferencingCondition {
                key: "flag".to_owned()
            })
        );

        let mut dangling = bool_field("flag", None);
        dangling.visible_when = Some(ScriptOptionCondition::Equals {
            field: "missing".to_owned(),
            equals: json!(true),
        });
        assert_eq!(
            ScriptManifest {
                meta: None,
                options: vec![dangling]
            }
            .validate(),
            Err(ScriptManifestValidationError::UnknownConditionTarget {
                key: "flag".to_owned(),
                referenced_field: "missing".to_owned(),
            })
        );

        let mut wrong_cond_type = string_field("extra", None);
        wrong_cond_type.visible_when = Some(ScriptOptionCondition::Equals {
            field: "flag".to_owned(),
            equals: json!("not-a-bool"),
        });
        assert!(matches!(
            ScriptManifest {
                meta: None,
                options: vec![bool_field("flag", None), wrong_cond_type]
            }
            .validate(),
            Err(ScriptManifestValidationError::InvalidConditionValue { key, .. }) if key == "extra"
        ));

        // Condition JSON must specify exactly one of `equals` or `one_of`.
        assert!(serde_json::from_value::<ScriptOptionCondition>(json!({"field": "a"})).is_err());
        assert!(
            serde_json::from_value::<ScriptOptionCondition>(
                json!({"field": "a", "equals": 1, "one_of": [1]})
            )
            .is_err()
        );
        let one_of: ScriptOptionCondition =
            serde_json::from_value(json!({"field": "mode", "one_of": ["auto", "custom"]})).unwrap();
        assert!(one_of.matches(&BTreeMap::from([("mode".to_owned(), json!("custom"))])));
        assert!(!one_of.matches(&BTreeMap::from([("mode".to_owned(), json!("other"))])));
    }

    #[test]
    fn manifest_rejects_default_values_violating_field_constraints() {
        let invalid_select_default = ScriptManifest {
            meta: None,
            options: vec![ScriptOptionField {
                key: "mode".to_owned(),
                label: "Mode".to_owned(),
                description: None,
                group: None,
                required: false,
                visible_when: None,
                spec: ScriptOptionFieldSpec::Select {
                    default: Some("nonexistent".to_owned()),
                    options: vec![choice("Auto", "auto")],
                },
            }],
        };
        assert!(matches!(
            invalid_select_default.validate(),
            Err(ScriptManifestValidationError::InvalidDefaultValue { key, .. }) if key == "mode"
        ));

        let invalid_number_default = ScriptManifest {
            meta: None,
            options: vec![ScriptOptionField {
                key: "count".to_owned(),
                label: "Count".to_owned(),
                description: None,
                group: None,
                required: false,
                visible_when: None,
                spec: ScriptOptionFieldSpec::Number {
                    default: Some(1.5),
                    min: Some(1.0),
                    max: Some(10.0),
                    step: Some(1.0),
                    integer: true,
                },
            }],
        };
        assert!(matches!(
            invalid_number_default.validate(),
            Err(ScriptManifestValidationError::InvalidDefaultValue { key, .. }) if key == "count"
        ));
    }

    #[test]
    fn validate_script_options_checks_types_ranges_patterns_visibility_and_size_limit() {
        let manifest = sample_manifest();

        // When mode defaults to "auto", custom_doh is hidden so omitting it passes!
        validate_script_options(&manifest, &BTreeMap::new()).unwrap();

        // Switching mode to "custom" makes custom_doh visible and required.
        assert_eq!(
            validate_script_options(
                &manifest,
                &BTreeMap::from([("mode".to_owned(), json!("custom"))])
            ),
            Err(ScriptOptionsValidationError::MissingRequired {
                key: "custom_doh".to_owned()
            })
        );

        // Providing a custom_doh that fails the https:// pattern is rejected.
        assert_eq!(
            validate_script_options(
                &manifest,
                &BTreeMap::from([
                    ("mode".to_owned(), json!("custom")),
                    (
                        "custom_doh".to_owned(),
                        json!("http://insecure.example/dns")
                    ),
                ])
            ),
            Err(ScriptOptionsValidationError::PatternMismatch {
                key: "custom_doh".to_owned(),
                pattern: "^https://.+".to_owned(),
            })
        );

        // Valid custom_doh passes.
        validate_script_options(
            &manifest,
            &BTreeMap::from([
                ("mode".to_owned(), json!("custom")),
                (
                    "custom_doh".to_owned(),
                    json!("https://dns.quad9.net/dns-query"),
                ),
                ("port".to_owned(), json!(1080)),
                ("regions".to_owned(), json!(["hk", "jp"])),
                ("bypass_domains".to_owned(), json!(["+.corp", "+.home"])),
            ]),
        )
        .unwrap();

        // Unknown key is rejected.
        assert_eq!(
            validate_script_options(
                &manifest,
                &BTreeMap::from([("unknown_key".to_owned(), json!(true))])
            ),
            Err(ScriptOptionsValidationError::UnknownOption {
                key: "unknown_key".to_owned()
            })
        );

        // Non-integer or out-of-range number is rejected.
        assert_eq!(
            validate_script_options(
                &manifest,
                &BTreeMap::from([("port".to_owned(), json!(80.5))])
            ),
            Err(ScriptOptionsValidationError::ExpectedInteger {
                key: "port".to_owned()
            })
        );
        assert!(matches!(
            validate_script_options(
                &manifest,
                &BTreeMap::from([("port".to_owned(), json!(70000))])
            ),
            Err(ScriptOptionsValidationError::NumberOutOfRange { key, .. }) if key == "port"
        ));

        // Exceeding string_list max_items is rejected.
        assert_eq!(
            validate_script_options(
                &manifest,
                &BTreeMap::from([(
                    "bypass_domains".to_owned(),
                    json!(["1", "2", "3", "4", "5", "6", "7", "8", "9"])
                )])
            ),
            Err(ScriptOptionsValidationError::TooManyItems {
                key: "bypass_domains".to_owned(),
                len: 9,
                max: 8,
            })
        );

        // Exceeding 64 KiB serialized payload is rejected.
        let large_manifest = ScriptManifest {
            meta: None,
            options: vec![string_field("blob", None)],
        };
        let huge = "a".repeat(MAX_OPTIONS_JSON_BYTES + 16);
        assert!(matches!(
            validate_script_options(
                &large_manifest,
                &BTreeMap::from([("blob".to_owned(), json!(huge))])
            ),
            Err(ScriptOptionsValidationError::PayloadTooLarge { .. })
        ));
    }

    #[test]
    fn resolve_script_options_merges_defaults_and_falls_back_on_stale_saved_values() {
        let manifest = sample_manifest();
        let saved = BTreeMap::from([
            ("enable_dns".to_owned(), json!(false)),
            // Stale invalid enum value after script upgrade -> falls back to default "auto"
            ("mode".to_owned(), json!("removed_legacy_mode")),
            // Stale wrong type for integer port -> falls back to default 7890
            ("port".to_owned(), json!("not-a-number")),
            // Removed option from an older script version -> ignored
            ("obsolete_flag".to_owned(), json!(true)),
            // Valid secret value without a default -> preserved
            ("api_token".to_owned(), json!("sk-live-secret")),
        ]);

        let resolved = resolve_script_options(&manifest, &saved);
        assert_eq!(resolved.get("enable_dns"), Some(&json!(false)));
        assert_eq!(resolved.get("mode"), Some(&json!("auto")));
        assert_eq!(resolved.get("port"), Some(&json!(7890)));
        assert_eq!(resolved.get("regions"), Some(&json!(["hk"])));
        assert_eq!(resolved.get("bypass_domains"), Some(&json!(["+.lan"])));
        assert_eq!(resolved.get("api_token"), Some(&json!("sk-live-secret")));
        assert!(!resolved.contains_key("custom_doh"));
        assert!(!resolved.contains_key("obsolete_flag"));
    }

    #[test]
    fn redact_secret_options_masks_secret_fields_only() {
        let manifest = sample_manifest();
        let values = BTreeMap::from([
            ("mode".to_owned(), json!("auto")),
            ("api_token".to_owned(), json!("super-secret-token-123")),
        ]);

        let redacted = redact_secret_options(&manifest, &values);
        assert_eq!(redacted.get("mode"), Some(&json!("auto")));
        assert_eq!(
            redacted.get("api_token"),
            Some(&json!(REDACTED_SECRET_PLACEHOLDER))
        );
    }
}

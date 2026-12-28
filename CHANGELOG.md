# WSDL to Postman Changelog

## [Unreleased]

### Added

-   `requestType: 'SOAP'` option that generates a v3 collection of `soap-request` items, with SwA and MTOM attachments, WS-Security auth and fault examples.
-   `syncV3Collection(latest, existing, { syncExamples, deleteOrphanedRequests })` to merge a regenerated v3 collection into an existing one.
-   `result.warnings` on SOAP-mode conversions: structured, de-duplicated `{ code, message, ... }` entries, `[]` for a clean definition.

### Fixed

-   Multi-file WSDLs: imports and includes are found by their location before their namespace, so a schema pulled in with `xsd:include` is no longer dropped.
-   Multi-file WSDLs: `xsd:redefine`, `wsdl:import` and WSDL 2.0 `include` are merged instead of failing or losing types.
-   A folder holding one WSDL that references no other file is converted instead of failing with "doesn't contain any root file".
-   Multi-file WSDLs given with Windows paths find their imports and includes by location.
-   Fields of a type from another schema get that schema's prefix, and every prefix used in a request body is declared.
-   An element, attribute or message part that cannot be resolved keeps its own name and namespace, and its placeholder text names the missing reference as written, e.g. `<tns:colour>The element or type could not be found tns:Colour</tns:colour>`, instead of an unqualified `<error>` element. SOAP-mode conversions report each one as an `ELEMENT_NOT_FOUND` warning.
-   Attribute references to a global attribute declared in any schema of `wsdl:types` resolve, not only those declared in the first schema.
-   A schema component that cannot be converted, or a reference that cannot be resolved, no longer loses every element and type of `wsdl:types`. Only that component is left out, only the elements that use it get a placeholder, and SOAP-mode conversions report it as an `XSD_*` warning instead of writing to the console.
-   A sequence or choice with `maxOccurs` above 1 no longer replaces every body with an error placeholder, and a repeated element of a built-in or anonymous type is no longer dropped. Any element, sequence, choice or group ref with `maxOccurs` above 1 is written max(2, `minOccurs`) times, copies of a choice cycling through its branches, and no element more than 64 times.
-   An `xsd:any` wildcard inside a choice no longer replaces the body of the element that uses it with a placeholder and an `XSD_COMPONENT_SKIPPED` warning. Nothing is written for the wildcard, or for a branch that holds only wildcards: the choice shows one of its other branches, repeated copies cycle through those branches only, and a choice with no other branch adds nothing.
-   An inline (anonymous) complex type nested inside another one keeps its content, e.g. `<tns:customer><tns:address><tns:city>string</tns:city></tns:address></tns:customer>` instead of an empty `<tns:address/>`. Recursion through named types is still cut.
-   An `<xsd:element ref>` to a global element of a built-in type, e.g. `<xsd:element name="Comment" type="xsd:string"/>`, is written with its sample value (`<tns:Comment>string</tns:Comment>`) instead of being dropped, and a forward reference to one no longer replaces the element with a placeholder and an `XSD_UNRESOLVED_REFERENCE` warning. A ref to a global element of an anonymous simple type gets its value instead of an empty element. A ref to a global element of another schema is written in that element's namespace, as are its qualified fields, with its type's sample value instead of `default value`, without a double prefix such as `<tns:a:Item>`, and with its prefix declared on the message root, including a prefix declared only on the `<xsd:element ref>` node. A message root written with a default namespace also declares its own prefix when its fields or attributes use it, e.g. Workday's `wd:version`.
-   An element of type `xsd:negativeInteger` no longer replaces the body of its message with a placeholder and an `XSD_COMPONENT_SKIPPED` warning. A numeric element whose maximum is below 2, such as `xsd:negativeInteger`, `xsd:nonPositiveInteger` or a restriction with `maxInclusive` -5, gets a sample within its bounds instead of `2`; in SOAP mode the sample is the maximum, e.g. `-1`, `0` or `-5`.
-   Elements, types, groups and global attributes that share a local name across schemas of different namespaces resolve to the one of the namespace referenced, instead of the first one with that name. A WSDL 1.1 message part (`element=` or `type=`, also in `soap:header`) takes the element or type of its QName's namespace, with the prefix declared on the `wsdl:part`, `wsdl:message` or `wsdl:definitions`, e.g. `<b:Request><b:beta>100</b:beta></b:Request>` for `element="b:Request"` instead of urn:a's `<a:Request>`. A schema's reference to its own type, group or attribute, e.g. `type="tns:Money"`, uses that schema's definition, not an earlier schema's of the same name.
-   A QName prefix declared on a nested schema element (e.g. `<xsd:restriction base="soapenc:Array" xmlns:soapenc="...">`), or only on `wsdl:definitions` and used in `base=`, `ref=`, `itemType=`, `memberTypes=`, `substitutionGroup=` or `refer=`, no longer makes its schema component fail with an `XSD_COMPONENT_SKIPPED` warning. A prefix redeclared on a nested element, e.g. `<xsd:element name="customer" xmlns:tns="urn:shared" type="tns:Customer"/>`, applies only to that element instead of every later sibling. Unprefixed own-type references under a default WSDL namespace keep resolving to the target namespace.
-   In a schema whose default namespace is XML Schema (`<schema xmlns="http://www.w3.org/2001/XMLSchema">`), unprefixed built-in references such as `type="int"`, `base="decimal"` or `ref="schema"` resolve to the XML Schema built-ins instead of the target namespace. Their samples match the prefixed form (`<intElem>100</intElem>` instead of `2`, `<varInt>100</varInt>` instead of an empty `<varInt/>`), and a global element named like a built-in, e.g. `<element name="int" type="int"/>`, no longer refers to itself, which reported an `XSD_UNRESOLVED_REFERENCE` warning. Unprefixed references to the schema's own types keep resolving to the target namespace.

### Changed

-   The collection description holds only the WSDL's own documentation. Conversion diagnostics are no longer appended to it, in either output mode.
-   Upgraded fast-xml-parser from 3.21.1 to 5.12.1, which fixes its known advisories, and write XML with fast-xml-builder. Entities are still left as written, and a document that declares an external entity is rejected.

## [v3.0.0] - 2026-10-21

### Breaking Changes

-   Drop support for node &lt; v22.

### Fixed

-   Upgraded libxmljs2 to v0.37.0 to support Node 24 and linux-arm64 binaries.

## [v2.2.2] - 2026-08-19

### Chore

-   Add npm publish GH action.

## [v2.2.1] - 2026-08-19

### Chore

-   Updated xmldom to @xmldom/xmldom.

## [v2.2.0] - 2025-09-24

-   Unlock dependency versions in package.json.

## [v2.1.0] - 2025-08-06

## [v2.0.0] - 2025-03-07

### Breaking Changes

-   Drop support for node &lt; v18.

## [v1.14.0] - 2024-12-09

### Added

-   [#10466](https://github.com/postmanlabs/postman-app-support/issues/10466) Added support for soap headers in request body

## [v1.13.1] - 2024-07-22

### Fixed

-   Fixed TypeError occurring for files with non UTF-8 encoding while parsing.

## [v1.13.0] - 2024-07-10

### Chore

-   Updated postman-collection to v4.4.0.

## [v1.12.3] - 2024-06-20

### Fixed

-   Updated direct access to constructor prototype props to class props to make sure minification with keepClass attributes doesn't affect conversion.

## [v1.12.2] - 2024-05-21

### Fixed

-   Upgraded libxmljs2 to v0.32.0 to support the arm64 binaries.

## [v1.12.1] - 2024-02-15

### Fixed

-   Downgraded libxmljs2 since latest version requires minimum node v18 and current package supports v16.

## [v1.12.0] - 2024-02-15

### Fixed

-   Fixed issue where UserErrors were reported as conversion errors.

## [v1.11.0] - 2024-01-18

## [v1.10.0] - 2023-06-27

### Added

-   [#11768](https://github.com/postmanlabs/postman-app-support/issues/11768) Added support for element and attribute prefixes for qualified schema types and elements.

### Fixed

-   Fixed issue where max stack size was reached while generating collection from certain WSDL definition.

## [v1.9.0] - 2023-05-04

### Added

-   Assigned user errors for various handled errors and updated error messaging to be more actionable. 

### Fixed

-   Fixed issue where conversion was failing with TypeError in case tns namespace is not defined correctly. 

## [v1.8.1] - 2023-04-17

### Added

-   GitHub Actions for Release management.

### Changed

-   Bumped up minimum Node version to 12.
-   Unit tests now run on Node versions 12, 16 and 18.

### Fixed

-   Fixed an issue where conversion failed with typeeror while resolving non defined variables.
-   Fixed an issue where circular references were not correctly identified while resolving elements.
-   Fixed an issue where for multiple binding namespaces conversion was failing.

## [1.8.0] - 2023-03-30

### Fixed

-   Fixed issue where conversion failed with RangeError: Maximum stack size reached when recursive elements were present.
-   Fixed issue where conversion failed with typeeror with path.includes is not a function.

## Previous Releases

Newer releases follow the [Keep a Changelog](https://keepachangelog.com) format.

#### v1.7.1 (March 02, 2023)

-   Improve performance by removing unnecessary deep copying of objects

#### v1.7.0 (January 10, 2023)

-   Upgrade libxmljs2 to support node 18

#### v1.6.0 (January 03, 2023)

-   Fixed issue [#11267](https://github.com/postmanlabs/postman-app-support/issues/11267) - WSDL Definition without a portType defined fails to import correctly in Postman

#### v1.5.0 (December 23, 2022)

-   Fixed issue [#11329](https://github.com/postmanlabs/postman-app-support/issues/11329) - Imported WSDL collection contains incorrect separator & URL is not decoded completely.

#### v1.4.0 (November 09, 2022)

-   Fixed issue where for certain definitions "Maximum stack limit reached" error was thrown.

#### v1.3.0 (October 19, 2022)

-   Fixed issue where for namespace defined twice corresponding bodies were not resolved correctly. postmanlabs/postman-app-support#11296
-   Updated release scripts.
-   Made remote ref resolution related options internal.

#### v1.2.0 (August 12, 2022)

-   Added an externally defined namespace (in root) used in the schema into the schema so the xsd2json process does not throw an error.
-   Removed non required file from npm module from being published.

#### v1.1.0 (April 18, 2022)

-   Stable release
-   Removed libxmljs from package.json

[Unreleased]: https://github.com/postmanlabs/wsdl-to-postman/compare/v3.0.0...HEAD

[v3.0.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v2.2.2...v3.0.0

[v2.2.2]: https://github.com/postmanlabs/wsdl-to-postman/compare/v2.2.1...v2.2.2

[v2.2.1]: https://github.com/postmanlabs/wsdl-to-postman/compare/v2.2.0...v2.2.1

[v2.2.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v2.1.0...v2.2.0

[v2.1.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v2.0.0...v2.1.0

[v2.0.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.14.0...v2.0.0

[v1.14.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.13.1...v1.14.0

[v1.13.1]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.13.0...v1.13.1

[v1.13.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.12.3...v1.13.0

[v1.12.3]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.12.2...v1.12.3

[v1.12.2]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.12.1...v1.12.2

[v1.12.1]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.12.0...v1.12.1

[v1.12.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.11.0...v1.12.0

[v1.11.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.10.0...v1.11.0

[v1.10.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.9.0...v1.10.0

[v1.9.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.8.1...v1.9.0

[v1.8.1]: https://github.com/postmanlabs/wsdl-to-postman/compare/1.8.0...v1.8.1

[1.8.0]: https://github.com/postmanlabs/wsdl-to-postman/compare/v1.7.1...1.8.0

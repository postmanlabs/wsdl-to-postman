# Local patches to xsd2jsonschemafaker.js

`xsd2jsonschemafaker.js` is a bundled build of xsd2jsonschema and json-schema-faker. The changes below were made
directly in the bundle. Re-apply each one if the bundle is ever regenerated. Every patched spot carries a comment
with the marker `[local patch]`.

## NamespaceManager.resolveForwardReferences

- **What changed.** Each `this.resolveForwardReference(fRef)` call is wrapped in a `try`/`catch`. A reference that
  cannot be resolved is pushed to `this.unresolvedForwardReferences` as
  `{ fullTypeName, namespace, filename, message }` (the array is reset at the start of the method) and keeps its
  `FORWARD_REFERENCE#...` `$ref`, instead of the error leaving the `forEach`.
- **Why.** One forward reference that cannot be resolved (a dangling self-named reference such as
  `<element name="Code" type="tns:Code"/>`, or an element reference cycle) used to abort `processAllSchemas` for
  every schema of `wsdl:types`, so every element and type was lost. `lib/XSDToJsonSchemaParser.js` reads
  `unresolvedForwardReferences` after `processAllSchemas` and reports each entry as an `XSD_UNRESOLVED_REFERENCE`
  warning; `SchemaBuilderXSD.processTypeNotFound` handles the unresolved `$ref` per element.
- **Guarded by.** `test/unit/generationFixes/03-schemaIsolation.test.js`: "local patch of
  NamespaceManager.resolveForwardReferences" and the `i3-dangling-self-reference.wsdl` and
  `i3-element-reference-cycle.wsdl` tests fail without it.

## ConverterDraft04.handleElementGlobal

- **What changed.** A global element whose `type` is a built-in XSD type (`<element name="X" type="xsd:string"/>`)
  gets a named type: `namespaceManager.getType(name, ...)`, registered with `setSubSchema(name, ...)`, then filled with
  the built-in type's facets by `namespaceManager.builtInTypeConverter[local name of the type](null, type, xsd)`.
  Before, it registered an unnamed copy of the built-in type (`getBuiltInType`), which has no URI.
- **Why.** An `<element ref="tns:X"/>` to such an element serialized as `{}` when X was declared before the ref, so
  the element was dropped, and a forward reference to it threw `TypeError: Cannot read properties of undefined
  (reading 'toString')` in `JsonSchemaRef.resolveRef`. Now both declaration orders give `{ "$ref":
  "#/definitions/X" }` (`getType` also replaces a pending forward reference), and
  `SchemaBuilderXSD.getChildElement` writes the element with its type's sample value.
- **Guarded by.** `test/unit/generationFixes/08-refToBuiltinGlobalElement.test.js`: "local patch of
  handleElementGlobal" fails without it, as do the forward and backward ref tests of the same file.

## BuiltInTypeConverter.negativeInteger

- **What changed.** `negativeInteger` sets `maximum = -1` (XML Schema Part 2 section 3.3.15: maxInclusive -1).
  It used to set `maximum = 0` and `exclusiveMinimum = true`, a draft-04 boolean on the wrong bound.
- **Why.** The converter writes draft-07 schema files, whose numeric `exclusiveMinimum` setter throws
  `true must be a number`. Every element of type `xsd:negativeInteger` (or a restriction of it) failed to convert,
  and the component holding it was replaced by a placeholder with an `XSD_COMPONENT_SKIPPED` warning.
- **Guarded by.** `test/unit/generationFixes/09-negativeInteger.test.js`: "local patch of
  BuiltInTypeConverter.negativeInteger" fails without it, as do the `i9.wsdl` conversion tests of the same file.

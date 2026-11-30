# General
* [x] When something is changed, the user should be asked if all references should be updated. The point of this app is to keep things consistent and connected.
* [x] Remove all ID's that are not used by Camunda or Operaton.
* [x] Add a button for automatic generation of the ID to all ID fields.

# BPMN
* [x] A new type of task is needed: Expression (with feel language), icon shoud be "{}"
* [x] The properties of the tasks in the BPMN and the DRD should be the same.
* [x] When I add a DMN or Expression, a popup should ask what existing DMN or Expression I want to add or if I want to create a new task. If new:  ask what DRD to place the new task on (existing or new).
* [ ] Add a button that reorganises the BPMN drawing so it looks good? (least amount of crossing lines, lines not going behind objects, objects not overlapping, etc.)

# DRD
* [x] I should be able to add a DMN or Expression to a DRD.
* [x] When I add an input to a DMN or Expression, this should also be visible on the DRD.
* [x] When I connect an input to a DMN or Expression in the DRD, the parameters should be added to the DMN or Expression inputs.
* [x] Use the same icons in the DRD as in the BPMN tasks
* [x] When I add a DMN or Expression there should be a DMN or Expression Output object added to the Variables, all outputs should be children of the Output object.

# DMN
* [x] At the parameter selection bar there should be an edit properties button that shows a pop-up with the parameter properties. This is specially usefull for adding and removing enumeration option.

# Expression
* [x] When editing en Expression, there should be a list of input and output parameters to chose from to help write the expression.
* [x] Clicking on an input or output parameter inserts the correct refference into the expression at the cusor location.

# Variables
* [x] The representation should be a grid with sub grids for objects and array's.
* [x] I can only add 1 option to the enumeration data type, the "default value" should be a drop-down list with the options. 
* [x] It is not possible to add or delete generated Output objects in the Variables editor.
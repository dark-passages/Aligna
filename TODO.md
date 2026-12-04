# General
* [ ] When I open a diagram an object is often added inmediatly, prevent this from happening when I open a diagram.

# BPMN
* [ ] The mark for Default Sequence Flow should be on a location where Sequence Flow lines don't overlap so that it is clear what line is the default flow. 

# Task editor 
* [ ] At the top of the Task editor there is a dropdown list that shows all DMN and Expression tasks, Use the same icons as in the WorkspaceSidebar for DMN and Expression.

# Variables
* [ ] The ID of an output object should be linked to the task ID, not have it's own ID. (unless this is not possible in Camunda or Operaton)
* [ ] The Origin drop-down list currently only has 1 option, that means the drop down list can be replaced by the text "Process Var", make the layout look like the "Output Object" but in a different colour.
* [ ] An expression can return a single result, this does not have to be an object.

# Database Sources
* [ ] Add a friendly name to the variables.

# Expression task
* [ ] When I select an output variable that is part of a structure like applicant.creditScore, the full string is inserted into the Feel expression editor, but the editor does not allow the use of a ".", insert the correct text for output variables.
* [ ] When I open the output variable properties I see that the friendly name is updated (the task-name is inserted before it or the name is removed), this should not happen.
* [ ] When I save the output properties the ID is generated again, this should not be done when I press save. 

# Examples
* [ ] Add more detail to the examples, retrieve a specific row from the database, like the "Approved Interest Rate" used for a "Credit Tier" that is valid at a certain date.
* [ ] Add more detail to the examples, add / update a row in the database at the end of the process.
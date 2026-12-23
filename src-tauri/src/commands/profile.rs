//! Who uses this computer (ADR-0021, ADR-0048): a student's name and register number, or a
//! teacher's name, employee ID and department, asked once at first setup.

use tauri::State;

use kgpractica_store::profile::{Role, StudentProfile};

use crate::error::AppResult;
use crate::services::profile::{
    self, DEPARTMENTS, EMPLOYEE_ID_EXAMPLE, RegisterFormat, StudentProfileView,
};
use crate::state::AppState;

#[tauri::command]
pub fn get_student_profile(state: State<'_, AppState>) -> AppResult<StudentProfileView> {
    Ok(StudentProfileView {
        profile: state.store()?.student_profile()?,
        register_example: RegisterFormat::from_build().example,
        employee_id_example: EMPLOYEE_ID_EXAMPLE.to_owned(),
        departments: DEPARTMENTS.iter().map(|d| (*d).to_owned()).collect(),
    })
}

/// Checks and records a student's details. A correction adds a new row; the old one is kept,
/// and both are in the next submission.
#[tauri::command]
pub fn set_student_profile(
    state: State<'_, AppState>,
    name: String,
    register_number: String,
) -> AppResult<StudentProfile> {
    let name = profile::normalize_name(&name)?;
    let register_number = RegisterFormat::from_build().normalize(&register_number)?;
    Ok(state.store()?.record_student_profile(
        &name,
        &register_number,
        &crate::clock::now_rfc3339(),
    )?)
}

/// Checks and records a teacher's details (ADR-0048). Like a student's, a correction or a
/// change of role adds a row and the old ones are kept. Being a teacher here grants nothing:
/// Teach decides access from the GitHub account.
#[tauri::command]
pub fn set_teacher_profile(
    state: State<'_, AppState>,
    name: String,
    employee_id: String,
    department: String,
) -> AppResult<StudentProfile> {
    let name = profile::normalize_name(&name)?;
    let employee_id = profile::normalize_employee_id(&employee_id)?;
    let department = profile::normalize_department(&department)?;
    Ok(state.store()?.record_profile(
        Role::Teacher,
        &name,
        &employee_id,
        Some(&department),
        &crate::clock::now_rfc3339(),
    )?)
}

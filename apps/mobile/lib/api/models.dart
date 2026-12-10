class SessionUser {
  const SessionUser({
    required this.id,
    required this.username,
    required this.fullName,
    required this.mustChangePassword,
    required this.roles,
    required this.permissions,
    this.schoolId,
  });

  final String id;
  final String username;
  final String fullName;
  final bool mustChangePassword;
  final List<String> roles;
  final List<String> permissions;
  final String? schoolId;

  factory SessionUser.fromJson(Map<String, dynamic> json) {
    return SessionUser(
      id: json['id'] as String,
      username: json['username'] as String,
      fullName: json['fullName'] as String,
      mustChangePassword: json['mustChangePassword'] as bool? ?? false,
      roles: (json['roles'] as List<dynamic>? ?? const []).cast<String>(),
      permissions: (json['permissions'] as List<dynamic>? ?? const [])
          .cast<String>(),
      schoolId: json['schoolId'] as String?,
    );
  }
}

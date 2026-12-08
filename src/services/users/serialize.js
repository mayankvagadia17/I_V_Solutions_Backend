// The only user shape that leaves the API. Never includes the password hash or lockout internals.
const toPublicUser = (u) => ({
  id: u.id,
  role: u.role,
  name: u.name,
  mobile: u.mobile,
  status: u.status,
  mustChangePassword: u.mustChangePassword,
  lastLoginAt: u.lastLoginAt ?? null,
  createdAt: u.createdAt,
});

module.exports = { toPublicUser };

export const users = [
  {
    id: 1,
    username: "budi",
    name: "Budi Santoso",
    role: "customer",
    passwordHash:
      "$2b$10$95Wq3NKXTdbDsR3fVCbNg.8f1aurxdw3o6GWQdapN5GF6V2IpCOMO",
  },
  {
    id: 2,
    username: "siti",
    name: "Siti Rahma",
    role: "customer",
    passwordHash:
      "$2b$10$aJll1JkP.B55ACifUOZWCOOSRQCWeCt8R29L73yz1w/PdJdj7ohV6",
  },
  {
    id: 3,
    username: "admin",
    name: "Admin Toko",
    role: "admin",
    passwordHash:
      "$2b$10$6Vn2AiKo3kIis7p7H2ptEOQsRXjlX8F/bsnLdSGN3kmAdlM2ZzgI2",
  },
];
export function findUser(username) {
  return users.find((user) => user.username === username);
}

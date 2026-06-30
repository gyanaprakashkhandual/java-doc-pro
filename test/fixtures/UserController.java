package com.example.demo.controller;

import org.springframework.web.bind.annotation.*;
import java.util.List;
import java.util.Optional;

@RestController
@RequestMapping("/api/users")
public class UserController {

    private final UserService userService;

    public UserController(UserService userService) {
        this.userService = userService;
    }

    @GetMapping
    public List<User> listUsers() {
        return userService.findAll();
    }

    @GetMapping("/{id}")
    public Optional<User> getUser(@PathVariable Long id) {
        return userService.findById(id);
    }

    @PostMapping
    public User createUser(@RequestBody CreateUserRequest request) {
        return userService.create(request);
    }

    @DeleteMapping("/{id}")
    public void deleteUser(@PathVariable Long id) throws UserNotFoundException {
        userService.delete(id);
    }

    /**
     * Searches users by display name fragment, case-insensitively.
     * @param query the partial display name to search for
     * @return matching users, ordered by relevance
     */
    @GetMapping("/search")
    public List<User> searchUsers(@RequestParam String query) {
        return userService.search(query);
    }
}

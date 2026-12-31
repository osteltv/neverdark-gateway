// Neverdark Gateway launcher for Windows.
//
// It starts the packaged server with the bundled Node runtime, waits until the
// gateway answers, and opens the browser. Closing this window stops the gateway.
//
// Data lives in %APPDATA%\Neverdark Gateway\data so it survives upgrades and
// uninstallation. Nothing is written next to the installed program.
package main

import (
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"
	"time"
)

const (
	firstPort  = 8787
	lastPort   = 8797
	startupMax = 60 * time.Second
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintf(os.Stderr, "\nNeverdark Gateway failed to start: %v\n", err)
		fmt.Fprintf(os.Stderr, "Logs from the gateway process are printed above. Press Enter to close.\n")
		fmt.Scanln()
		os.Exit(1)
	}
}

func run() error {
	installDir, err := installDirectory()
	if err != nil {
		return err
	}

	nodeExe := filepath.Join(installDir, "node.exe")
	serverEntry := filepath.Join(installDir, "app", "server", "index.mjs")
	webDist := filepath.Join(installDir, "app", "web", "dist")
	if _, err := os.Stat(serverEntry); err != nil {
		return fmt.Errorf("the application files are incomplete (%s is missing); reinstall Neverdark Gateway", serverEntry)
	}
	if _, err := os.Stat(nodeExe); err != nil {
		return fmt.Errorf("the bundled runtime is missing (%s); reinstall Neverdark Gateway", nodeExe)
	}

	// Already running? Just show it again instead of starting a second gateway.
	for port := firstPort; port <= lastPort; port++ {
		if healthy(port) {
			fmt.Printf("Neverdark Gateway is already running at http://127.0.0.1:%d\n", port)
			openBrowser(port)
			return nil
		}
	}

	port, err := freePort()
	if err != nil {
		return err
	}

	dataDir := filepath.Join(os.Getenv("APPDATA"), "Neverdark Gateway", "data")
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return fmt.Errorf("cannot create the data directory %s: %w", dataDir, err)
	}

	baseURL := fmt.Sprintf("http://127.0.0.1:%d", port)
	cmd := exec.Command(nodeExe, serverEntry)
	cmd.Env = append(os.Environ(),
		"NDG_START=1",
		"HOST=127.0.0.1",
		"PORT="+strconv.Itoa(port),
		"NDG_DATA_DIR="+dataDir,
		"NDG_WEB_DIST="+webDist,
		"NDG_ADMIN_ORIGIN="+baseURL,
	)
	cmd.Dir = installDir
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x00000200} // CREATE_NEW_PROCESS_GROUP

	fmt.Println("Neverdark Gateway")
	fmt.Println("-----------------")
	fmt.Printf("Data:      %s\n", dataDir)
	fmt.Printf("Address:   %s\n", baseURL)
	fmt.Println()

	if err := cmd.Start(); err != nil {
		return fmt.Errorf("cannot start the gateway process: %w", err)
	}

	deadline := time.Now().Add(startupMax)
	for time.Now().Before(deadline) {
		if healthy(port) {
			fmt.Printf("Ready. Opening %s in your browser.\n", baseURL)
			fmt.Println("Keep this window open while you use the gateway; close it to stop the gateway.")
			openBrowser(port)
			return cmd.Wait()
		}
		if cmd.ProcessState != nil && cmd.ProcessState.Exited() {
			return fmt.Errorf("the gateway process exited during startup (exit code %d)", cmd.ProcessState.ExitCode())
		}
		time.Sleep(500 * time.Millisecond)
	}

	_ = cmd.Process.Kill()
	return fmt.Errorf("the gateway did not answer on %s within %s", baseURL, startupMax)
}

func installDirectory() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	resolved, err := filepath.EvalSymlinks(exe)
	if err != nil {
		resolved = exe
	}
	return filepath.Dir(resolved), nil
}

func freePort() (int, error) {
	for port := firstPort; port <= lastPort; port++ {
		listener, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
		if err == nil {
			_ = listener.Close()
			return port, nil
		}
	}
	return 0, fmt.Errorf("no free port between %d and %d", firstPort, lastPort)
}

func healthy(port int) bool {
	client := &http.Client{Timeout: 700 * time.Millisecond}
	response, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d/api/health", port))
	if err != nil {
		return false
	}
	defer response.Body.Close()
	return response.StatusCode == http.StatusOK
}

func openBrowser(port int) {
	url := fmt.Sprintf("http://127.0.0.1:%d", port)
	_ = exec.Command("cmd", "/c", "start", "", url).Start()
}

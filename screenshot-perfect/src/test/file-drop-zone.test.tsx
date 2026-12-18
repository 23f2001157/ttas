import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { FileDropZone, formatFileSize } from "@/components/ui/file-drop-zone";

describe("formatFileSize", () => {
  it("formats 0 bytes correctly", () => {
    expect(formatFileSize(0)).toBe("0 B");
  });

  it("formats bytes, kilobytes, and megabytes", () => {
    expect(formatFileSize(500)).toBe("500 B");
    expect(formatFileSize(2048)).toBe("2 KB");
    expect(formatFileSize(1048576 * 2.5)).toBe("2.5 MB");
  });
});

describe("FileDropZone", () => {
  it("renders with custom label and description", () => {
    render(
      <FileDropZone
        label="Upload Curriculum"
        description="Drop xlsx here"
        onFilesSelected={() => {}}
      />
    );

    expect(screen.getByText("Upload Curriculum")).toBeInTheDocument();
    expect(screen.getByText("Drop xlsx here")).toBeInTheDocument();
  });

  it("accepts valid .xlsx dropped files and notifies onFilesSelected", () => {
    const handleFiles = vi.fn();
    render(<FileDropZone onFilesSelected={handleFiles} />);

    const dropBox = screen.getByRole("button");
    const testFile = new File(["dummy content"], "courses.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    fireEvent.drop(dropBox, {
      dataTransfer: {
        files: [testFile],
      },
    });

    expect(handleFiles).toHaveBeenCalledTimes(1);
    expect(handleFiles).toHaveBeenCalledWith([testFile]);
  });

  it("ignores rapid duplicate drop events within debounce threshold", () => {
    const handleFiles = vi.fn();
    render(<FileDropZone onFilesSelected={handleFiles} />);

    const dropBox = screen.getByRole("button");
    const testFile = new File(["dummy content"], "courses.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    fireEvent.drop(dropBox, {
      dataTransfer: {
        files: [testFile],
      },
    });

    // Rapid second drop (e.g. native event firing right alongside synthetic event)
    fireEvent.drop(dropBox, {
      dataTransfer: {
        files: [testFile],
      },
    });

    expect(handleFiles).toHaveBeenCalledTimes(1);
  });

  it("rejects non-.xlsx files and displays a validation banner", () => {
    const handleFiles = vi.fn();
    render(<FileDropZone onFilesSelected={handleFiles} accept=".xlsx" />);

    const dropBox = screen.getByRole("button");
    const badFile = new File(["dummy pdf"], "document.pdf", {
      type: "application/pdf",
    });

    fireEvent.drop(dropBox, {
      dataTransfer: {
        files: [badFile],
      },
    });

    expect(handleFiles).not.toHaveBeenCalled();
    expect(screen.getByText(/Invalid file format/i)).toBeInTheDocument();
    expect(screen.getByText(/document\.pdf/i)).toBeInTheDocument();
  });

  it("displays list of selected files with remove buttons", () => {
    const handleRemove = vi.fn();
    const file1 = new File(["data1"], "electives1.xlsx", { type: "text/plain" });
    const file2 = new File(["data2"], "electives2.xlsx", { type: "text/plain" });

    render(
      <FileDropZone
        multiple
        files={[file1, file2]}
        onFilesSelected={() => {}}
        onFileRemoved={handleRemove}
      />
    );

    expect(screen.getByText("electives1.xlsx")).toBeInTheDocument();
    expect(screen.getByText("electives2.xlsx")).toBeInTheDocument();
    expect(screen.getByText("Selected Files (2)")).toBeInTheDocument();

    const removeButtons = screen.getAllByTitle(/Remove electives/i);
    expect(removeButtons).toHaveLength(2);
    fireEvent.click(removeButtons[0]!);
    expect(handleRemove).toHaveBeenCalledWith("electives1.xlsx");
  });

  it("handles empty or disabled drop zone gracefully", () => {
    const handleFiles = vi.fn();
    render(<FileDropZone onFilesSelected={handleFiles} disabled />);

    const dropBox = screen.getByRole("button");
    const testFile = new File(["dummy content"], "courses.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    fireEvent.drop(dropBox, {
      dataTransfer: {
        files: [testFile],
      },
    });

    expect(handleFiles).not.toHaveBeenCalled();
  });

  it("notifies onFileSelected when single file is selected via input change", () => {
    const handleSingleFile = vi.fn();
    const handleFiles = vi.fn();
    const { container } = render(
      <FileDropZone
        onFileSelected={handleSingleFile}
        onFilesSelected={handleFiles}
      />
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const testFile = new File(["content"], "curriculum.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    fireEvent.change(input, {
      target: { files: [testFile] },
    });

    expect(handleSingleFile).toHaveBeenCalledTimes(1);
    expect(handleSingleFile).toHaveBeenCalledWith(testFile);
    expect(handleFiles).toHaveBeenCalledTimes(1);
    expect(handleFiles).toHaveBeenCalledWith([testFile]);
  });
});
